import test from 'node:test'
import assert from 'node:assert/strict'
import { rows } from '../packages/engine/src/composition'
import {
  compileMetrics,
  compileMetricsResult,
  counter,
  gauge,
  histogram,
  increment,
  observe,
  setGauge,
  type MetricProgram,
  type MetricUpdate,
} from '../packages/engine/src/metrics'

const damage = counter('damage', { labels: ['weapon'], retention: 7 })
const sword = { weapon: 'sword' },
  bow = { weapon: 'bow' }
const combat: MetricProgram = {
  version: 1,
  scope: 'player',
  clock: 'simulation',
  instruments: [damage],
  views: [
    { id: 'total', metric: 'damage', op: 'sum' },
    { id: 'dps', metric: 'damage', op: 'rate', window: 5 },
    { id: 'sword', metric: 'damage', op: 'increase', window: 5, labels: sword },
    { id: 'past', metric: 'damage', op: 'increase', window: 5, offset: 2 },
  ],
}
const plan = compileMetrics(combat)

test('five-second combat window expires and enters the delayed window on exact microsecond boundaries', () => {
  const live = plan.create('Mage')
  const notifications: MetricUpdate[] = []
  live.observe((delta) => notifications.push(delta))
  assert.equal(live.nextTick, null)
  live.commit(10_000_000, [increment(damage, sword, 100)])
  assert.equal(live.nextTick, 12_000_000)
  live.commit(12_000_000, [increment(damage, bow, 50)])
  assert.deepEqual(live.values, { total: 150, dps: 30, sword: 100, past: 100 })
  live.commit(14_999_999)
  assert.equal(live.nextTick, 15_000_000)
  live.commit(15_000_000)
  assert.deepEqual(live.values, { total: 150, dps: 10, sword: 0, past: 150 })
  live.commit(17_000_000)
  assert.deepEqual(live.values, { total: 150, dps: 0, sword: 0, past: 50 })
  assert.equal(live.nextTick, 19_000_000)
  live.commit(19_000_000)
  assert.equal(live.nextTick, null)
  assert.equal(live.read('past'), 0)
  assert.equal(notifications.length, 6)
  assert.equal(notifications[1].previous.dps, 20)
  assert.ok(Object.isFrozen(notifications[1].values))
  const group = rows.compileQuery({
    value: rows.pipe(
      rows.read('input'),
      rows.groupBy({ weapon: rows.field('labels.weapon') }, { amount: rows.sum(rows.field('value')) }),
    ),
  })
  assert.deepEqual(group.read(live.series('damage')), [
    { weapon: 'sword', amount: 100 },
    { weapon: 'bow', amount: 50 },
  ])
})

test('expiry and new hits in a single commit never publish an intermediate zero', () => {
  const live = plan.create('Mage')
  const seen: unknown[] = []
  const stop = live.subscribe('dps', (n, prev) => seen.push([n, prev]))
  live.commit(0, [increment(damage, bow, 100)])
  live.commit(5_000_000, [increment(damage, bow, 75), increment(damage, sword, 25)])
  assert.deepEqual(seen, [[20, 0]])
  live.commit(10_000_000)
  assert.deepEqual(seen, [
    [20, 0],
    [0, 20],
  ])
  stop()
  live.commit(11_000_000, [increment(damage, sword)])
  assert.equal(seen.length, 2)
})

test('a failing screen cannot undo a commit, interrupt siblings or reenter a writer', () => {
  const live = plan.create('Mage')
  const seen: unknown[] = []
  live.subscribe('dps', () => live.commit(1))
  live.observe(({ values }) => seen.push(values.total))
  const result = live.tryCommit(1, [increment(damage, sword, 4)])
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'metrics.notify')
  assert.equal(result.error.cause?.code, 'metrics.reentrant')
  assert.equal(result.error.context.committed, true)
  assert.deepEqual(seen, [4])
  assert.equal(live.read('total'), 4)
  assert.throws(() => live.subscribe('typo', () => {}), /metrics.view/)
})

test('quantiles use nearest rank, variance uses population size, empty measurements stay distinct from zero', () => {
  const ops = ['count', 'avg', 'sum', 'min', 'max', 'variance', 'stddev'] as const
  const live = compileMetrics({
    version: 1,
    scope: 'world',
    clock: 'wall',
    instruments: [
      histogram('frame', { buckets: [4, 8, 16], retention: 1 }),
      gauge('memory', { retention: 1 }),
    ],
    views: [
      ...ops.map((op) => ({ id: op, op, metric: 'frame', window: 1 })),
      { id: 'p50', op: 'quantile', quantile: 0.5, metric: 'frame', window: 1 },
      { id: 'p99', op: 'quantile', quantile: 0.99, metric: 'frame', window: 1 },
      { id: 'growth', op: 'delta', metric: 'memory', window: 1 },
    ],
  }).create('Test')
  assert.equal(live.read('avg'), null)
  assert.equal(live.read('p99'), null)
  live.commit(0, [
    ...[2, 4, 6, 8].map((v) => observe('frame', v)),
    setGauge('memory', 8),
    setGauge('memory', 3),
  ])
  assert.deepEqual(live.values, {
    count: 4,
    avg: 5,
    sum: 20,
    min: 2,
    max: 8,
    variance: 5,
    stddev: Math.sqrt(5),
    p50: 4,
    p99: 8,
    growth: -5,
  })
  live.commit(1_000_000)
  assert.equal(live.read('count'), 0)
  assert.equal(live.read('p99'), null)
  assert.equal(live.read('growth'), null)
})

test('invalid view metadata and counter sum overflow never publish partial results', () => {
  for (const patch of [
    { metric: 'unknown' },
    { labels: { region: 'x' } },
    { window: 7, offset: 1 },
    { op: 'rate', window: undefined },
    { op: 'delta' },
    { op: 'quantile' },
    { window: 0.0000009 },
  ]) {
    const view = { id: 'v', metric: 'damage', op: 'increase', window: 5, ...patch }
    assert.equal(compileMetricsResult({ ...combat, views: [view] }).ok, false)
  }
  const live = plan.create('Mage')
  live.commit(0, [increment(damage, sword, Number.MAX_SAFE_INTEGER)])
  assert.throws(() => live.commit(1, [increment(damage, bow)]), /metrics.overflow/)
  assert.equal(live.series('damage').length, 1)
  assert.equal(live.tick, 0)
  assert.equal(live.nextTick, 2_000_000)
})

test('irregular steps and offset views match a full rescan of the complete combat log', () => {
  let seed = 42
  const draw = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0)
  const s = plan.create('player'),
    all: { tick: number; hit: number; weapon: string }[] = []
  let tick = 0
  for (let i = 0; i < 500; i++) {
    tick += draw() % 900_000
    const writes = Array.from({ length: draw() % 4 }, () => {
      const weapon = draw() % 2 ? 'sword' : 'bow'
      const hit = draw() % 2000
      all.push({ tick, hit, weapon })
      return increment('damage', { weapon }, hit)
    })
    s.commit(tick, writes)
    const total = (end: number, width: number, weapon?: string) =>
      all.reduce(
        (sum, x) =>
          x.tick > end - width && x.tick <= end && (!weapon || x.weapon === weapon) ? sum + x.hit : sum,
        0,
      )
    assert.deepEqual(s.values, {
      total: total(tick, Infinity),
      dps: total(tick, 5e6) / 5,
      sword: total(tick, 5e6, 'sword'),
      past: total(tick - 2e6, 5e6),
    })
    const expected = Math.min(
      ...all.flatMap((x) => [x.tick + 2e6, x.tick + 5e6, x.tick + 7e6]).filter((t) => t > tick),
    )
    assert.equal(s.nextTick, expected === Infinity ? null : expected)
  }
})
