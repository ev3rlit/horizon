// Use the production gRPC and training registry around serial arena leases.
// Holding an RPC response does not hold or roll back a committed decision.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { listenTraining } from '../../packages/hosting-grpc/server.mjs'
import { trainingSessions } from '../../packages/engine/src/hosting/training.ts'
import { Simulation } from '../../packages/engine/src/simulation/driver.ts'
import { arenaSpace } from '../../packages/engine/src/simulation/space.ts'
import { point } from './server.mjs'
import { vectors, actions } from './vectors.mjs'

const wireOnly = process.argv.includes('--wire')
const controls = new Map()
const runs = []
const ends = []
let leases = 0

// Both combatants stand still, exactly one metre of travel from projectile
// origin to first contact. The impact falls inside physics tick 7,200.
function config(seed) {
  const positions = { blue: { x: -0.5, y: 0 }, red: { x: 0.5, y: 0 } }
  const sign = seed === 72 ? 1 : -1
  const projectiles = [72, 73].includes(seed)
    ? [
        {
          source: sign === 1 ? 'blue' : 'red',
          x: -0.7 * sign,
          y: 0,
          vx: (sign * 120) / 7199.5,
          vy: 0,
          damage: 100,
        },
      ]
    : []
  return { seed, limit: 7200, arena: { positions, projectiles } }
}

const registry = trainingSessions(
  arenaSpace,
  { capacity: 64, maxRows: 64, history: 16 },
  (session, slot) => {
    const sim = new Simulation(slot)
    leases++
    return {
      reset(seed) {
        return point(sim.reset(config(seed)))
      },
      step([blue, red]) {
        const f = sim.step(sim.observe().token, { blue, red })
        const run = controls.get(session)?.run
        if (run) {
          run.transitions++
          run.ticks += f.ticks
          run.reward += f.rewards.blue
        }
        if (f.reason !== 'decision') ends.push([f.reason, f.tick, f.limitReached])
        return point(f)
      },
      close() {
        sim.dispose()
        leases--
      },
    }
  },
)
if (!registry.ok) throw Error(registry.error.code)
const api = registry.value

const server = await listenTraining({
  ...api,
  openSession(input) {
    const opened = api.openSession(input)
    const cut = /^(before|after|deadline|lost)0$/.exec(input.slots[0])
    if (opened.ok && cut) {
      const run = { cut: cut[1], width: input.slots.length, transitions: 0, ticks: 0, reward: 0 }
      runs.push(run)
      controls.set(opened.value.session, {
        run,
        reached: Promise.withResolvers(),
        resume: Promise.withResolvers(),
      })
    }
    return opened
  },
  async stepBatch(input) {
    const gate = controls.get(input.session)
    if (!gate || gate.started || input.request !== 42) return api.stepBatch(input)
    gate.started = true
    if (gate.run.cut === 'before') {
      // A cancelled stream can arrive late. Fence the session while this
      // request is still outside the registry and then attempt admission.
      gate.reached.resolve()
      await gate.resume.promise
      const reply = await api.stepBatch(input)
      gate.run.late = reply.ok ? reply.value.status : reply.error.code
      return reply
    }
    const reply = await api.stepBatch(input)
    gate.reached.resolve()
    if (gate.run.cut === 'lost') {
      await api.closeSession(input.session)
      throw Error('response and session lost after commit')
    }
    await gate.resume.promise
    return reply
  },
  async getResult(input) {
    // The previous reset is a read-only barrier. A lookup of the committed
    // step can release the held response only after cancellation or timeout.
    const gate = controls.get(input.session)
    if (gate && input.request === 41) await gate.reached.promise
    if (gate && input.request === 42 && gate.run.cut !== 'before') gate.resume.resolve()
    return api.getResult(input)
  },
  async closeSession(session) {
    const reply = await api.closeSession(session)
    controls.get(session)?.resume.resolve()
    return reply
  },
})
let summary
let tmp
try {
  // Compile the checkout's schema even on a machine without generated stubs.
  tmp = await mkdtemp(join(tmpdir(), 'arena-faults-'))
  const run = (args) =>
    promisify(execFile)(process.env.H6_PYTHON ?? 'python3', ['-B', ...args], {
      timeout: 120000,
      env: { ...process.env, PYTHONPATH: tmp },
    })
  await run([
    '-m',
    'grpc_tools.protoc',
    '-Ipackages/hosting-grpc',
    '--python_out=' + tmp,
    '--grpc_python_out=' + tmp,
    'packages/hosting-grpc/training.proto',
  ])
  const file = join(tmp, 'vectors.json')
  await writeFile(file, JSON.stringify({ vectors, actions }))
  const args = [fileURLToPath(new URL('./python/test_faults.py', import.meta.url)), server.address, file]
  if (wireOnly) args.push('--wire')
  const { stdout } = await run(args)
  summary = JSON.parse(stdout)
} finally {
  for (const gate of controls.values()) {
    gate.reached.resolve()
    gate.resume.resolve()
  }
  await server.close()
  if (tmp) await rm(tmp, { recursive: true, force: true })
}
assert.equal(leases, 0)
assert.equal(runs.length, 8)
for (const row of runs) {
  const expected = row.cut === 'before' ? 0 : row.width
  if (!expected) assert.equal(row.late, 'training.session')
  assert.equal(row.transitions, expected)
  assert.equal(row.ticks, 12 * expected)
  assert.ok(Math.abs(row.reward - 0.119 * expected) < 1e-10)
}
const reasons = wireOnly ? [] : ['limit', 'blue', 'limit', 'blue', 'red']
assert.deepEqual(
  ends,
  reasons.map((reason) => [reason, 7200, true]),
)
console.log(JSON.stringify({ ...summary, runs, ends, leases }))
