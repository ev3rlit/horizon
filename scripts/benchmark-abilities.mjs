// Run after build:core. Use --module=/path/to/an/independent/dist/index.js
// to measure an implementation of the original portable definition contract.
import { strict as assert } from 'node:assert'
import { performance, PerformanceObserver } from 'node:perf_hooks'
import { Session } from 'node:inspector/promises'
import { cpus, platform, release, arch, totalmem } from 'node:os'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { setImmediate } from 'node:timers/promises'

const arg = (key, fallback) =>
  process.argv
    .slice(2)
    .find((a) => a.startsWith('--' + key + '='))
    ?.slice(key.length + 3) ?? fallback
const load = arg('module', 'dist/core/gameplay/index.js')
const library = await import(pathToFileURL(resolve(load)))
const modern = typeof library.AbilityRuntime === 'function'
const engine = modern
  ? await import(new URL('../composition/index.js', pathToFileURL(resolve(load))))
  : undefined
const seed = 2419,
  count = Number(arg('count', 1000)),
  warmup = Number(arg('warmup', 3)),
  repetitions = Number(arg('runs', 101))
const saves = Number(arg('saves', 7))
for (const n of [count, warmup, repetitions, saves]) assert.ok(Number.isSafeInteger(n) && n > 0)
assert.ok(global.gc, 'Run Node with --expose-gc')
const config = {
  maxPeriodicExecutionsPerAdvance: 100000,
  maxTimedTransitionsPerAdvance: 100000,
  maxNotificationsPerDrain: 1_000_000,
}
const ok = (r) => {
  if (r.status !== 'Succeeded' || r.notificationErrors.length) throw Error(JSON.stringify(r))
  return r.value
}
const row = (kind, id, data) => ({ schemaVersion: 1, kind, id, data })
const scalar = (value) => ({ kind: 'Scalar', value })
const add = (attribute, value) => ({ attribute, operation: 'Add', magnitude: scalar(value) })
const data = [
  row('AttributeSet', 'Stats', {
    attributes: [
      { id: 'Health', base: 100000, min: 0 },
      { id: 'Attack', base: 10 },
    ],
  }),
  row('Effect', 'Buff', {
    durationType: 'Infinite',
    grantedTags: ['Buff.Active'],
    modifiers: [add('Attack', 1)],
  }),
  row('Effect', 'Dot', {
    durationType: 'Duration',
    duration: scalar(0.5),
    period: scalar(0.25),
    modifiers: [add('Health', -1)],
  }),
  row('Ability', 'Aim', {
    implementation: { kind: 'Ability', id: 'bench.aim', version: 1 },
    ownedTags: ['Focus'],
  }),
  row('AbilitySet', 'Boots', { effects: [{ definition: 'Buff' }], tags: ['Gear.Boots'] }),
]
const impl = { 'bench.aim': () => {} }
const start = () => {
  if (modern) {
    const mod = library.AbilityRuntime.processor(impl, config)
    const plan = engine.compileGame(library.gameplay({ definitions: data }), { processors: [mod] })
    return { session: plan.create({ seed }).processor(mod), mod, plan }
  }
  const registry = new library.DefinitionRegistry()
  for (const d of data) ok(registry.prepare(d))
  return { session: ok(library.GasSession.create(registry, impl, config)) }
}
const summary = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const q = (p) => sorted[Math.ceil(p * sorted.length) - 1]
  return {
    n: sorted.length,
    p50: q(0.5),
    p95: q(0.95),
    p99: q(0.99),
    ownersPerSecond: (1000 * count) / q(0.5),
    max: sorted.at(-1),
    ms: values,
  }
}
const stats = {}
let timing = false
function time(name, op) {
  if (!timing) return op()
  const t = performance.now(),
    result = op(),
    elapsed = performance.now() - t
  ;(stats[name] ??= []).push(elapsed)
  return result
}
const gcs = []
const observer = new PerformanceObserver((list) => {
  for (const e of list.getEntries()) gcs.push({ ms: e.duration, at: e.startTime, kind: e.detail.kind })
})
observer.observe({ entryTypes: ['gc'] })
const memory = () => ({ heap: process.memoryUsage().heapUsed, rss: process.memoryUsage().rss })
const collect = async () => {
  global.gc()
  await setImmediate()
  global.gc()
  await setImmediate()
  return memory()
}
const before = await collect()
const { session, mod, plan } = start()
const actors = [],
  grants = []
const setup = performance.now()
for (let i = 0; i < count; i++) {
  const actor = ok(session.createSystem(['Stats']))
  actors.push(actor)
  grants.push(ok(actor.grant('Aim')))
  ok(actor.apply('Buff'))
}
const setupMs = performance.now() - setup
const atRest = await collect()
let reads = 0,
  round = 0
const batch = () => {
  round++
  time('idleWithBuff', () => ok(session.advance(0.125)))
  time('tagQuery', () => {
    for (const a of actors) reads += ok(a.getTagCount('Buff'))
  })
  time('update', () => {
    for (const a of actors) ok(a.setBase('Attack', 10 + (round & 1)))
  })
  time('activateCancel', () => {
    for (let i = 0; i < actors.length; i++) ok(actors[i].cancel(ok(actors[i].tryActivate(grants[i]))))
  })
  time('equipRemove', () => {
    for (const a of actors) ok(a.removeSet(ok(a.applySet('Boots'))))
  })
  time('applyDot', () => {
    for (const a of actors) ok(a.apply('Dot'))
  })
  time('pulse', () => ok(session.advance(0.25)))
  time('pulseAndExpire', () => ok(session.advance(0.25)))
}
for (let i = 0; i < warmup; i++) batch()
const afterWarmup = await collect()
const begin = performance.now()
timing = true
for (let i = 0; i < repetitions; i++) batch()
timing = false
const end = performance.now(),
  hot = memory()
// GC entries arrive in a later check phase. Drain both native and observer
// callbacks before filtering, excluding the explicit post-batch collections.
const retained = await collect()
await setImmediate()
await setImmediate()
const natural = gcs.filter((g) => g.at >= begin && g.at < end)
assert.ok(gcs.length > 0, 'GC observation unsupported')
const gc = {
  count: natural.length,
  totalMs: natural.reduce((n, g) => n + g.ms, 0),
  maxMs: Math.max(0, ...natural.map((g) => g.ms)),
}
const inspector = new Session()
inspector.connect()
const interval = 32768
await inspector.post('HeapProfiler.startSampling', {
  samplingInterval: interval,
  includeObjectsCollectedByMajorGC: true,
  includeObjectsCollectedByMinorGC: true,
})
batch()
let { profile } = await inspector.post('HeapProfiler.stopSampling')
inspector.disconnect()
const allocation = {
  interval,
  samples: profile.samples.length,
  estimatedBytes: profile.samples.reduce((sum, entry) => sum + entry.size, 0),
}
profile = null
assert.equal(reads, round * count)
const verify = (a, expected) => {
  const s = a.snapshot()
  assert.equal(s.attributes.Health.current, expected)
  assert.equal(s.attributes.Attack.current, 11 + (round & 1))
  assert.equal(s.effects.length, 1)
  assert.equal(s.activations.length, 0)
  assert.equal(s.tags.Buff, 1)
  assert.equal(s.sets.length, 0)
}
const health = 100000 - 2 * round
for (const a of actors) verify(a, health)
let bytes
function exerciseSaves() {
  // Exercise live effects and a simultaneous deadline during every restore.
  for (const a of actors) ok(a.apply('Dot'))
  for (let i = 0; i <= saves; i++) {
    timing = i > 0
    const save = time('snapshot', () => session.run.snapshot())
    const text = time('stringify', () => JSON.stringify(save))
    bytes = Buffer.byteLength(text)
    const value = time('parse', () => JSON.parse(text))
    const copy = time('restore', () => plan.restore(value))
    const other = copy.processor(mod)
    assert.equal(other.resources().scheduled, count)
    ok(other.advance(0.5))
    for (const a of [actors[0], actors.at(-1)]) verify(other.resolveSystem(a.id), health - 2)
    copy.dispose()
    assert.deepEqual(Object.values(other.resources()), [0, 0, 0, 0, 0, 0])
    timing = false
  }
  ok(session.advance(0.5))
}
if (modern) exerciseSaves()
ok(session.dispose())
let residues = 0
for (const a of actors)
  residues +=
    a.events.subscriptionCount +
    a.inputs.subscriptionCount +
    a.snapshot().effects.length +
    a.snapshot().activations.length
assert.equal(residues, 0)
if (modern) assert.ok(Object.values(session.resources()).every((n) => n === 0))
actors.length = grants.length = 0
const disposed = await collect()
observer.disconnect()
console.log(
  JSON.stringify({
    machine: {
      cpu: cpus()[0].model,
      cores: cpus().length,
      os: platform() + ' ' + release() + ' ' + arch(),
      ram: totalmem(),
      node: process.version,
      v8: process.versions.v8,
    },
    runtime: modern ? 'everlight' : 'reference',
    count,
    seed,
    randomDraws: 0,
    observers: 0,
    config,
    warmup,
    repetitions,
    saves: modern ? saves : null,
    units:
      'wall ms per batch; 0.125s idle, two 0.25s advances; allocations sampled separately in one more batch',
    percentiles:
      'nearest rank. Below 100 observations p99 is the sample maximum, not a stable tail estimate.',
    gc,
    allocation,
    memoryBytes: {
      before,
      atRest,
      afterWarmup,
      hot,
      retained,
      disposed,
      peakRSS: process.resourceUsage().maxRSS * 1024,
    },
    cleanup: { residues, ...(modern ? session.resources() : {}) },
    verification: { reads, round, health },
    setupMs,
    bytes,
    timings: Object.fromEntries(
      Object.entries(stats).map(([name, samples]) => [name, summary(samples)]),
    ),
  }),
)
