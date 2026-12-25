import assert from 'node:assert/strict'
import test from 'node:test'
import {
  compileMetrics,
  compileMetricsResult,
  counter,
  gauge,
  histogram,
  summary,
  increment,
  observe,
  setGauge,
  type MetricProgram,
} from '../packages/engine/src/metrics'
import { seconds, minutes } from '../packages/engine/src/chrono/units'

const kills = counter('combat.kills', {
  labels: ['region', 'weapon'],
  retention: seconds(5),
  maxSeries: 2,
  maxSamples: 3,
})
const frame = histogram('frame.duration', { unit: 'ms', buckets: [8, 16], retention: minutes(1) })
const forest = { region: 'forest', weapon: 'sword' }
const weapons = { weapon: 'bow', region: 'forest' }
const data: MetricProgram = {
  version: 1,
  scope: 'player',
  clock: 'simulation',
  instruments: [kills, gauge('hp'), summary('damage'), frame],
}

test('plans detach declarations, normalize label order, separate owners and keep totals after expiry', () => {
  const original = structuredClone(data)
  const plan = compileMetrics(original)
  original.instruments[0].labels!.pop()
  assert.deepEqual(compileMetrics(JSON.parse(JSON.stringify(plan.ir))).ir, plan.ir)
  assert.ok(Object.isFrozen(plan.ir.instruments[0].labels))
  const a = plan.create('Alice'),
    b = plan.create('Bob')
  const labels = { ...forest }
  a.commit(0, [
    increment(kills, labels, 18),
    increment(kills, { weapon: 'sword', region: 'forest' }),
    setGauge('hp', 9),
  ])
  labels.weapon = 'axe'
  assert.equal(a.series(kills.id).length, 1)
  assert.deepEqual(a.series(kills.id)[0], { kind: 'counter', tick: 0, value: 19, labels: forest })
  a.commit(1, [increment(kills, weapons, 2), setGauge('hp', 4)])
  assert.equal(a.series('hp')[0].value, 4)
  assert.deepEqual(b.series(kills.id), [])
  const previous = a.history(kills.id)
  assert.ok(Object.isFrozen(previous[0].labels))
  a.commit(5_000_000)
  assert.deepEqual(a.history(kills.id), [{ tick: 1, labels: weapons, value: 2 }])
  assert.equal(previous.length, 3)
  a.commit(5_000_001)
  assert.deepEqual(a.history(kills.id), [])
  assert.deepEqual(
    a.series(kills.id).map((s) => s.value),
    [19, 2],
  )
  assert.throws(() => a.history('hp'), /metrics.history/)
  a.dispose()
  a.dispose()
  assert.throws(() => a.commit(5_000_002), /metrics.disposed/)
  assert.throws(() => a.series(kills.id), /metrics.disposed/)
  b.commit(0, [increment(kills, forest)])
})

test('a refusal after eviction and repeated writes restores the full prior transaction', () => {
  const s = compileMetrics(data).create('A')
  s.commit(1, [increment(kills, forest), setGauge('hp', 70)])
  const before = s.series(kills.id),
    history = s.history(kills.id)
  const failure = s.tryCommit(6_000_000, [
    increment(kills, forest),
    increment(kills, forest),
    setGauge('hp', 1),
    increment(kills, weapons),
    increment(kills, { region: 'coast', weapon: 'bow' }),
  ])
  assert.ok(!failure.ok)
  assert.equal(failure.error.code, 'metrics.maxSeries')
  assert.deepEqual(failure.error.path, ['writes', 4])
  assert.equal(s.tick, 1)
  assert.equal(s.series('hp')[0].value, 70)
  assert.deepEqual(s.series(kills.id), before)
  assert.deepEqual(s.history(kills.id), history)
  assert.throws(() => s.commit(2, Array(3).fill(increment(kills, forest))), /metrics.maxSamples/)
  assert.deepEqual(s.history(kills.id), history)
  s.commit(6_000_000, [increment(kills, weapons)])
  assert.equal(s.history(kills.id).length, 1)
})

test('inclusive upper bounds, overflow bucket and distribution moments use each observation once', () => {
  const s = compileMetrics({ ...data, clock: 'wall' }).create('profiler')
  s.commit(
    42,
    [4, 8, 9, 16, 80].flatMap((v) => [observe(frame, v), observe('damage', v)]),
  )
  const stats = { tick: 42, labels: {}, min: 4, max: 80, count: 5, sum: 117, value: 80 }
  assert.deepEqual(s.series(frame.id), [{ ...stats, kind: 'histogram', buckets: [2, 2, 1] }])
  assert.deepEqual(s.series('damage'), [{ ...stats, kind: 'summary', buckets: [] }])
  assert.throws(
    () => s.commit(43, [observe('damage', 1e308), observe('damage', 1e308)]),
    /metrics.overflow/,
  )
  assert.deepEqual(s.series('damage'), [{ ...stats, kind: 'summary', buckets: [] }])
})

test('schema and linker reject bad definitions, units, unsafe counts, unexpected labels and backwards time', () => {
  for (const instruments of [
    [kills, kills],
    [gauge('speed', { labels: ['x', 'x'] })],
    [histogram('frame', { buckets: [1, 1] })],
    [gauge('x', { retention: 0.0000001 })],
    [counter('temp', { unit: 'K' })],
    [{ kind: 'typo', id: 'x' }],
  ]) {
    assert.equal(compileMetricsResult({ ...data, instruments }).ok, false)
  }
  const s = compileMetrics({
    ...data,
    instruments: [kills, gauge('ratio', { unit: 'normalized' })],
  }).create('A')
  s.commit(20, [increment(kills, forest, Number.MAX_SAFE_INTEGER)])
  for (const change of [
    increment(kills, forest),
    increment(kills, forest, -1),
    increment(kills, weapons, 0.1),
    increment(kills, { region: 'forest' }),
    increment(kills, { ...weapons, bad: 'x' }),
    setGauge(kills, 0, forest),
    increment('missing'),
    setGauge('ratio', 1.2),
    setGauge('ratio', NaN),
  ]) {
    assert.equal(s.tryCommit(21, [change]).ok, false)
  }
  assert.throws(() => s.commit(19), /metrics.tick/)
  assert.throws(() => s.commit(21.5), /metrics.tick/)
  assert.equal(s.tick, 20)
  assert.equal(s.series(kills.id)[0].value, Number.MAX_SAFE_INTEGER)
  assert.deepEqual(s.series('ratio'), [])
})
