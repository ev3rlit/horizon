// Run from the checkout root with H6_PYTHON set to a grpcio-tools interpreter.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { Simulation } from '../../packages/engine/src/simulation/driver.ts'
import { serve } from './server.mjs'

const cases = Array.from({ length: 64 }, (_, i) => [
  'ABC'[i] ?? 'W' + i,
  70 + i,
  i === 1 ? [0, 1] : [i % 27, (5 * i + 1) % 27],
])

// Use a separate fixed-clock simulation and a separate projection to the
// protocol. Full state and ordered events are only in the server trace.
function serial([slot, seed, [blue, red]]) {
  const sim = new Simulation(slot)
  try {
    const initial = sim.reset({
      seed,
      timing: 'fixed',
      limit: 120,
      arena: slot === 'B' ? { damage: 100 } : {},
    })
    return [initial, sim.step(initial.token, { blue, red })]
  } finally {
    sim.dispose()
  }
}
function wire({ views, rewards, ticks, atUs, reason }) {
  const seats = [views.blue, views.red]
  return {
    observation: seats.flatMap((v) => v.observation),
    mask: seats.flatMap((v) => v.mask),
    reward: rewards.blue,
    ticks,
    atUs,
    reason: reason === 'red' ? 'defeat' : reason,
  }
}
const expected = new Map(cases.map((c) => [c[0], serial(c)]))
const tmp = await mkdtemp(join(tmpdir(), 'simulation-batches-'))
const python = (...args) =>
  promisify(execFile)(process.env.H6_PYTHON ?? 'python3', ['-B', ...args], {
    env: { ...process.env, PYTHONPATH: tmp },
    timeout: 120000,
  })

async function verify(workers, width) {
  const trace = []
  const server = await serve({ workers, capacity: 64, fixture: true, trace: (row) => trace.push(row) })
  try {
    const { stdout } = await python(
      'examples/training/python/verify_batches.py',
      server.address,
      String(width),
      JSON.stringify(cases),
    )
    const { calls, batches } = JSON.parse(stdout)
    const { steps, resets, transitions, traceErrors, threads, free } = server.inspect()
    assert.equal(new Set(threads).size, workers)
    assert.ok(threads.every((id) => id > 0))
    assert.deepEqual(
      [calls, steps, resets, transitions, traceErrors, free],
      [64 / width, 64 / width, 1, 64, 0, 64],
    )
    assert.equal(batches.length, 1 + calls)
    const slots = [...expected.keys()]
    assert.deepEqual(
      batches[0][1].map(([slot]) => slot),
      slots,
    )
    const stepped = batches.slice(1).flatMap(([, rows]) => rows.map(([slot]) => slot))
    assert.deepEqual(stepped, slots.reverse())
    assert.equal(trace.length, 128)
    assert.equal(new Set(trace.map((r) => r.session)).size, 1)
    const rows = new Map(trace.map((r) => [r.request + '/' + r.slot, r.frame]))
    const worlds = new Map()
    const terminal = []
    for (const [i, [request, batch]] of batches.entries()) {
      assert.equal(request, i + 1)
      assert.equal(batch.length, i ? width : 64)
      for (const [slot, status, point] of batch) {
        const key = request + '/' + slot
        const actual = rows.get(key)
        assert.ok(actual, key)
        rows.delete(key)
        if (!i) worlds.set(slot, actual.token.world)
        const frame = expected.get(slot)[i ? 1 : 0]
        assert.deepEqual(actual, { ...frame, token: { ...frame.token, world: worlds.get(slot) } }, key)
        assert.deepEqual(point, wire(frame), key)
        if (status === 'terminal') terminal.push(slot)
      }
    }
    assert.equal(rows.size, 0)
    assert.equal(new Set(worlds.values()).size, 64)
    assert.deepEqual(terminal, ['B'])
    console.log(
      JSON.stringify({ workers, width, calls, steps, rows: stepped.length, transitions, terminal }),
    )
  } finally {
    await server.close()
  }
}

try {
  await python(
    '-m',
    'grpc_tools.protoc',
    '-Ipackages/hosting-grpc',
    '--python_out=' + tmp,
    '--grpc_python_out=' + tmp,
    'packages/hosting-grpc/training.proto',
  )
  for (const workers of [2, 4]) for (const width of [1, 16, 64]) await verify(workers, width)
} finally {
  await rm(tmp, { recursive: true, force: true })
}
