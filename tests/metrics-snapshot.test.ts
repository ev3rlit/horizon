import assert from 'node:assert/strict'
import test from 'node:test'
import {
  compileMetrics,
  counter,
  gauge,
  histogram,
  increment,
  observe,
  setGauge,
  summary,
  type MetricSnapshot,
} from '../packages/engine/src/metrics'

const plan = compileMetrics({
  version: 1,
  scope: 'player',
  clock: 'simulation',
  instruments: [
    counter('hits', { labels: ['skill'], retention: 3, maxSeries: 3 }),
    gauge('hp'),
    histogram('distance', { unit: 'm', retention: 2, buckets: [1, 4] }),
    summary('speed', { retention: 2 }),
  ],
  views: [
    { id: 'all', metric: 'hits', op: 'sum' },
    { id: 'recent', metric: 'hits', op: 'rate', window: 2, offset: 1 },
  ],
})
function start() {
  const a = plan.create('hunter')
  a.commit(0, [
    increment('hits', { skill: 'bow' }, 10),
    observe('distance', 5),
    observe('speed', 7),
    setGauge('hp', 100),
  ])
  a.commit(2e6, [increment('hits', { skill: 'sword' }, 20), observe('distance', 1), observe('speed', 3)])
  a.commit(3e6, [
    increment('hits', { skill: 'bow' }, 1),
    observe('distance', 4),
    observe('speed', 8),
    setGauge('hp', 80),
  ])
  return a
}
test('a JSON checkpoint reconstructs totals, samples and alarms from an expired prefix and its ordered suffix', () => {
  const a = start()
  const saved = a.snapshot()
  assert.equal(saved.channels[0].prefix[0].value, 10)
  assert.equal(saved.channels[0].history.length, 2)
  const other = compileMetrics(JSON.parse(JSON.stringify(plan.ir))).restore(
    JSON.parse(JSON.stringify(saved)),
  )
  assert.equal(other.owner, 'hunter')
  assert.equal(other.nextTick, 4e6)
  assert.equal(other.read('recent'), 10)
  assert.equal(other.read('all'), 31)
  for (const now of [4e6, 5e6, 6e6, 21e6]) {
    for (const s of [a, other]) {
      s.commit(now, [
        increment('hits', { skill: 'bow' }, 3),
        observe('speed', 1.5),
        observe('distance', 2),
      ])
    }
    assert.deepEqual(other.snapshot(), a.snapshot())
    assert.equal(other.nextTick, a.nextTick)
    assert.deepEqual(other.values, a.values)
    for (const { id } of plan.ir.instruments) assert.deepEqual(other.series(id), a.series(id))
  }
  assert.equal(saved.channels[0].history.length, 2)
  assert.equal(plan.restore(saved).read('all'), 31)
})

test('invalid checkpoints fail before replacing the live owner', () => {
  const a = start()
  const saved = a.snapshot()
  const changes: ((s: MetricSnapshot) => void)[] = [
    (s) => (s.program.views[0].labels = { skill: 'bow' }),
    (s) => s.channels.pop(),
    (s) => s.channels[0].prefix.push(s.channels[0].prefix[0]),
    (s) => (s.channels[0].prefix[0].tick = 1),
    (s) => (s.channels[0].prefix[0].value = -1),
    (s) => (s.channels[0].history[0].labels = { wrong: 'sword' }),
    (s) => s.channels[0].history.reverse(),
    (s) => (s.channels[0].history[1].tick = s.tick + 1),
    (s) => (s.channels[0].history[0].value = Number.MAX_SAFE_INTEGER),
    (s) => s.channels[1].history.push({ tick: 1, labels: {}, value: 3 }),
    (s) => Object.assign(s.channels[2].prefix[0], { buckets: [0, 0, 0] }),
    (s) => Object.assign(s.channels[3].prefix[0], { max: -2 }),
  ]
  for (const change of changes) {
    const bad = structuredClone(saved)
    change(bad)
    assert.equal(plan.tryRestore(bad).ok, false, change.toString())
    assert.deepEqual(a.snapshot(), saved)
  }
  assert.throws(
    () =>
      compileMetrics({ ...plan.ir, clock: 'wall' })
        .create('hud')
        .snapshot(),
    /metrics.clock/,
  )
})

test('every checkpoint agrees with an uninterrupted run across repeated expiry and ring compaction', () => {
  let live = plan.create('hunter')
  const continuous = plan.create('hunter')
  for (let i = 0; i < 150; i++) {
    const tick = i * 123457
    const commands = [
      increment('hits', { skill: i % 3 ? 'bow' : 'sword' }, i),
      observe('distance', i % 10),
      observe('speed', 0.1 * i),
    ]
    continuous.commit(tick, commands)
    live.commit(tick, commands)
    live = plan.restore(JSON.parse(JSON.stringify(live.snapshot())))
    assert.deepEqual(live.values, continuous.values)
    assert.deepEqual(live.series('speed'), continuous.series('speed'))
    assert.deepEqual(live.snapshot(), continuous.snapshot())
  }
})
