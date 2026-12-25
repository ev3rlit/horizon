import test from 'node:test'
import assert from 'node:assert/strict'
import { call, read, literal } from '../packages/engine/src/context'
import { compileMetrics, counter, increment, type MetricSnapshot } from '../packages/engine/src/metrics'

const plan = compileMetrics({
  version: 1,
  clock: 'simulation',
  scope: 'encounter',
  instruments: [counter('damage', { retention: 7 })],
  views: [
    { id: 'dps', metric: 'damage', op: 'rate', window: 5 },
    { id: 'previous', metric: 'damage', op: 'increase', window: 5, offset: 2 },
  ],
  alerts: [{ id: 'delayed', view: 'previous', when: 'above', threshold: 0 }],
  derived: [{ id: 'secondsToKill', whenPositive: 'dps', value: call('per', literal(300), read('dps')) }],
  recordings: [
    { view: 'dps', retention: 20 },
    { view: 'secondsToKill', retention: 20, maxSamples: 3 },
  ],
})
const hit = (n: number) => increment('damage', {}, n)

test('a seek visits entry and expiry alarms, records derived gaps, and attaches no chart to gameplay', () => {
  const run = plan.create('arena')
  const notifications: number[] = []
  run.observe((u) => notifications.push(...u.events.map((e) => e.tick)))
  run.advanceToTick(1e6, [hit(100)])
  run.advanceToTick(2e6, [hit(25), hit(25)])
  const copy = plan.restore(JSON.parse(JSON.stringify(run.snapshot())))
  for (const live of [run, copy]) {
    live.advanceToTick(9e6)
    assert.deepEqual(live.recording('dps'), [
      { tick: 0, value: 0 },
      { tick: 1e6, value: 20 },
      { tick: 2e6, value: 30 },
      { tick: 6e6, value: 10 },
      { tick: 7e6, value: 0 },
    ])
    assert.deepEqual(live.recording('secondsToKill'), [
      { tick: 2e6, value: 10 },
      { tick: 6e6, value: 30 },
      { tick: 7e6, value: null },
    ])
    assert.equal(live.lastEvent('delayed')?.tick, 3e6)
    assert.equal(live.nextTick, null)
    assert.deepEqual(live.history('damage'), [])
    assert.equal(live.series('damage')[0].value, 150)
    assert.throws(() => live.recording('previous'), /recording/)
    assert.ok(Object.isFrozen(live.recording('dps')[0]))
    live.advanceToTick(27e6)
    assert.deepEqual(live.recording('dps'), [])
    assert.deepEqual(plan.restore(live.snapshot()).snapshot(), live.snapshot())
  }
  assert.deepEqual(notifications, [3e6])
  assert.deepEqual(run.snapshot(), copy.snapshot())
})

test('same-tick writes join their expiry and distinct commands keep order without duplicate points', () => {
  const run = plan.create('arena')
  run.commit(0, [hit(100)])
  run.advanceToTick(5e6, [hit(100)])
  run.commit(5e6, [hit(50)])
  run.commit(5e6, [hit(50)])
  assert.deepEqual(run.recording('dps'), [
    { tick: 0, value: 0 },
    { tick: 0, value: 20 },
    { tick: 5e6, value: 30 },
    { tick: 5e6, value: 40 },
  ])
  const saved = run.snapshot()
  assert.equal(run.tryCommit(6e6, [hit(-1)]).ok, false)
  assert.deepEqual(run.snapshot(), saved)
  const changes: ((s: MetricSnapshot) => void)[] = [
    (s) => s.recordings.pop(),
    (s) => s.recordings[0].points.reverse(),
    (s) => (s.recordings[0].points[0].tick = 1),
    (s) => (s.recordings[0].points.at(-1)!.value = 321),
    (s) => (s.recordings[0].points[0].value = 20),
    (s) => s.recordings[1].points.push({ tick: 5e6, value: 7.5 }),
  ]
  for (const change of changes) {
    const invalid = structuredClone(saved)
    change(invalid)
    assert.equal(plan.tryRestore(invalid).ok, false)
  }
  assert.throws(
    () =>
      compileMetrics({ ...plan.ir, recordings: [...plan.ir.recordings, { view: 'dps', retention: 1 }] }),
    /duplicate/,
  )
  assert.throws(
    () => compileMetrics({ ...plan.ir, recordings: [{ view: 'typo', retention: 1 }] }),
    /metrics.view/,
  )
})
