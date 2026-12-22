import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { arch, cpus, platform, release, totalmem } from 'node:os'
import { join, resolve } from 'node:path'
import { parse } from 'yaml'
import { compileWorlds, evaluateWorlds } from 'everlight-engine/worlds'
import { nodeWorldPool } from 'everlight-engine/worlds/node'
import { assetHost } from '../examples/multi-world-runtime/render.ts'

// No time thresholds. Correctness, ownership and identical workloads are
// asserted. Timings and whole-process memory are observations on this host.
assert.ok(global.gc, 'Run with node --expose-gc --import tsx')
const base = 'artifacts/multi-world-runtime'
await mkdir(base, { recursive: true })
const out = resolve(process.env.WORLD_EVIDENCE ?? (await mkdtemp(base + '/bench-')))
await mkdir(out, { recursive: true })
const write = (name, data) => writeFile(join(out, name + '.json'), JSON.stringify(data, null, 2) + '\n')
const config = {
  seed: 71,
  hz: 60,
  counts: [1, 4, 16],
  modes: ['headless', 'shared', 'private'],
  warmup: 120,
  frames: 300,
  repeats: 5,
  inputs: [
    { step: 120, event: 'attack' },
    { step: 240, event: 'defend' },
    { step: 360, event: 'attack' },
  ],
  jobs: 8,
  threads: 4,
  horizons: [60, 1800],
  workerWarmup: 2,
  workerRepeats: 9,
}
const env = {
  node: process.version,
  v8: process.versions.v8,
  arch: arch(),
  platform: platform(),
  release: release(),
  cpu: cpus()[0].model,
  logical: cpus().length,
  memoryBytes: totalmem(),
  command: ['node', ...process.execArgv, 'tests/multi-world-bench.mjs'],
}
const data = parse(await readFile('examples/multi-world-runtime/project.yaml', 'utf8'))
const battle = data.definitions.find((d) => d.id === 'battle')
const variant = (i) => battle.assets.map((key) => key + '_' + i)
// All instances and trials use one linked definition, including the asset
// allow-list. Only the key selected by each view changes between trials.
const plan = compileWorlds({
  version: 1,
  contexts: data.contexts,
  definitions: [
    {
      ...battle,
      assets: [
        ...battle.assets,
        ...Array.from({ length: Math.max(...config.counts) }, (_, i) => variant(i)).flat(),
      ],
    },
  ],
})
await write('environment', { env, config, project: plan.ir })
function distribution(values) {
  const xs = [...values].sort((a, b) => a - b)
  const at = (p) => xs[Math.ceil(p * xs.length) - 1]
  return { n: xs.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: at(1) }
}
function memory() {
  global.gc()
  const { heapUsed, arrayBuffers, rss } = process.memoryUsage()
  return { heapUsed, arrayBuffers, rss }
}
function assertReleased(stats) {
  assert.ok(
    Object.values(stats).every((n) => n === 0),
    JSON.stringify(stats),
  )
}
let control
async function run(count, mode, iteration) {
  const before = memory()
  const { host, created, released } = assetHost()
  // Count unique backing stores only. Never pin one through the release check.
  const buffers = new WeakSet()
  let assetBytes = 0,
    checksum = 0
  const add = ({ buffer }) => {
    if (buffers.has(buffer)) return
    buffers.add(buffer)
    assetBytes += buffer.byteLength
  }
  const live = plan.create({
    async load(key, signal) {
      const lease = await host.load(key.split('_')[0], signal)
      const item = lease.value
      if (item.isDataTexture) add(item.image.data)
      else
        for (const geometry of Object.values(item)) {
          if (geometry.index) add(geometry.index.array)
          for (const attribute of Object.values(geometry.attributes)) add(attribute.array)
        }
      return lease
    },
  })
  const worlds = [],
    views = [],
    outputs = []
  const simulationUs = [],
    frameUs = []
  let active, profiles, stats
  const start = performance.now()
  let setupMs
  try {
    for (let i = 0; i < count; i++) {
      const handle = live.instantiate('battle', 'duel' + i, config.seed)
      worlds.push(handle)
      const events = []
      outputs.push(events)
      live.subscribe(handle, ({ output }) => events.push(output))
      live.start(handle)
      if (mode === 'headless') continue
      const assets = mode === 'private' ? variant(i) : battle.assets
      views.push(
        await live.openView(
          handle,
          { id: 'field', camera: 'duel', target: 'display', assets },
          (resources) => {
            assert.equal(resources.size, 2)
            // CPU view extraction and observation only. The browser test measures
            // real draw calls, textures, targets and presentation separately.
            return {
              draw({ time, values }) {
                checksum += time + values['Knight.hp'] + values['Knight.foe']
              },
              dispose() {},
            }
          },
        ),
      )
    }
    setupMs = performance.now() - start
    const inputs = new Map(config.inputs.map((row) => [row.step, row.event]))
    for (let i = 0; i < config.warmup + config.frames; i++) {
      if (i === config.warmup) active = memory()
      const event = inputs.get(i)
      if (event) for (const h of worlds) live.post(h, event)
      const t = performance.now()
      const failures = live.advance(1 / config.hz)
      const middle = performance.now()
      for (const view of views) live.render(view)
      const end = performance.now()
      assert.deepEqual(failures, [])
      if (i >= config.warmup) {
        simulationUs.push((middle - t) * 1000)
        frameUs.push((end - t) * 1000)
      }
    }
    stats = live.stats()
    profiles = worlds.map((h) => live.profile(h))
    assert.equal(stats.references, views.length * 2)
    assert.equal(stats.resources, mode === 'private' ? 2 * count : mode === 'shared' ? 2 : 0)
    assert.equal(created.knight * 2, stats.resources)
    assert.equal(created.cloth, created.knight)
    assert.equal(created.buffers, 12 * created.knight)
    assert.equal(assetBytes > 0, !!views.length)
    assert.equal(checksum > 0, !!views.length)
    for (const [i, h] of worlds.entries()) {
      const snapshot = live.snapshot(h)
      const profile = profiles[i]
      assert.equal(profile.ticks.count, config.frames + config.warmup)
      assert.equal(profile.frames.count, views.length ? profile.ticks.count : 0)
      assert.equal(profile.entities, 1)
      assert.equal(profile.errors + profile.lagUs + profile.queued, 0)
      const observed = { simulation: snapshot.simulation, clock: snapshot.clock, outputs: outputs[i] }
      control ??= observed
      assert.deepEqual(observed, control, mode + '/' + count + '/' + iteration + '/' + h.id)
    }
  } finally {
    live.close()
  }
  const final = live.stats()
  assertReleased(final)
  assert.deepEqual(created, released)
  return {
    iteration,
    count,
    mode,
    setupMs,
    before,
    active,
    after: memory(),
    profiles,
    assetBytes,
    created,
    released,
    stats,
    final,
    checksum,
    simulationUs,
    frameUs,
  }
}
const cases = config.counts.flatMap((count) => config.modes.map((mode) => ({ count, mode })))
const trials = []
for (let iteration = 0; iteration < config.repeats; iteration++) {
  // Rotate starting order to reduce the dependence on JIT and host warmup.
  for (let i = 0; i < cases.length; i++) {
    const { count, mode } = cases[(i + 2 * iteration) % cases.length]
    trials.push(await run(count, mode, iteration))
  }
}
await write('control', control)
await write('trials', trials)
const worlds = cases.map(({ count, mode }) => {
  const rows = trials.filter((t) => t.count === count && t.mode === mode)
  const first = rows[0]
  const shared = trials.find((t) => t.count === 1 && t.mode === 'shared')
  for (const row of rows)
    assert.equal(
      row.assetBytes,
      shared.assetBytes * (mode === 'shared' ? 1 : mode === 'private' ? count : 0),
    )
  return {
    count,
    mode,
    entities: first.profiles.reduce((sum, p) => sum + p.entities, 0),
    simulationUs: distribution(rows.flatMap((t) => t.simulationUs)),
    frameUs: distribution(rows.flatMap((t) => t.frameUs)),
    setupMs: distribution(rows.map((t) => t.setupMs)),
    ownedStateBytes: first.profiles.reduce((sum, p) => sum + p.ownedStateBytes, 0),
    assetBytes: first.assetBytes,
    references: first.stats.references,
    resources: first.stats.resources,
    heapDelta: distribution(rows.map((t) => t.active.heapUsed - t.before.heapUsed)),
    heapAfterDelta: distribution(rows.map((t) => t.after.heapUsed - t.before.heapUsed)),
  }
})
console.table(
  worlds.map(({ count, mode, frameUs, assetBytes, ownedStateBytes }) => ({
    count,
    mode,
    p50us: frameUs.p50.toFixed(2),
    p95us: frameUs.p95.toFixed(2),
    assetBytes,
    ownedStateBytes,
  })),
)

async function workers(steps) {
  const live = plan.create()
  const pool = nodeWorldPool(config.threads)
  const runs = []
  const actions = Array.from({ length: config.jobs }, (_, i) => ({
    id: 'choice' + i,
    replay: { steps, inputs: [{ step: 0, event: i % 2 ? 'defend' : 'attack' }] },
  }))
  const initial = memory()
  let lanes, active
  try {
    const h = live.instantiate('battle', 'origin', config.seed)
    live.start(h)
    live.advance(0.5)
    live.pause(h)
    const saved = live.snapshot(h)
    for (let i = -config.workerWarmup - 1; i < config.workerRepeats; i++) {
      const phase = i < -config.workerWarmup ? 'cold' : i < 0 ? 'warmup' : 'timed'
      let previous
      for (const parallel of i % 2 === 0 ? [true, false] : [false, true]) {
        const start = performance.now()
        const result = await evaluateWorlds(plan, saved, actions, parallel ? { pool } : {})
        const wallMs = performance.now() - start
        if (previous) assert.deepEqual(result.results, previous)
        else previous = result.results
        assert.equal(new Set(result.runs.map((r) => r.thread)).size, parallel ? config.threads : 1)
        assert.ok(result.runs.every((r) => (parallel ? r.thread > 0 : r.thread === 0)))
        runs.push({
          phase,
          iteration: i,
          parallel,
          wallMs,
          elapsedMs: result.elapsedMs,
          lanes: result.runs,
        })
      }
      assert.deepEqual(live.snapshot(h), saved)
    }
    active = memory()
    lanes = pool.inspect()
    assert.ok(lanes.every((l) => !l.busy))
  } finally {
    live.close()
    await pool.close()
  }
  assertReleased(live.stats())
  assert.deepEqual(pool.inspect(), [])
  await write('workers-' + steps, {
    steps,
    actions,
    runs,
    lanes,
    initial,
    active,
    after: memory(),
    final: pool.inspect(),
  })
  const timed = runs.filter((r) => r.phase === 'timed')
  const parallel = timed.filter((r) => r.parallel)
  const jobs = parallel.flatMap((r) => r.lanes)
  assert.ok(jobs.every((r) => r.reused && r.reusedSnapshot))
  return {
    steps,
    jobs: config.jobs,
    threads: config.threads,
    coldMs: runs.find((r) => r.parallel).wallMs,
    serialMs: distribution(timed.filter((r) => !r.parallel).map((r) => r.wallMs)),
    poolMs: distribution(parallel.map((r) => r.wallMs)),
    computeMs: distribution(jobs.map((r) => r.computeMs)),
    // This includes message cloning, scheduling and round trip. Overlapping
    // jobs must not be summed to estimate wall time or network bandwidth.
    roundTripOutsideComputeMs: distribution(jobs.map((r) => r.elapsedMs - r.computeMs)),
  }
}
const evaluation = []
for (const steps of config.horizons) evaluation.push(await workers(steps))
await write('summary', { env, config, worlds, evaluation })
console.log(JSON.stringify({ out, evaluation }))
