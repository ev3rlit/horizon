import assert from 'node:assert/strict'
import test from 'node:test'
import {
  mark,
  increment,
  counter,
  compileMetrics,
  gauge,
  setGauge,
  type MetricEvent,
  type MetricProgram,
} from '../packages/engine/src/metrics'

const matches = { monster: 'goblin', region: 'forest' }
const hunter: MetricProgram = {
  version: 1,
  scope: 'player',
  clock: 'simulation',
  instruments: [counter('kills', { labels: ['monster', 'region', 'weapon'], retention: 1 })],
  views: [
    { id: 'forest', metric: 'kills', op: 'sum', labels: matches },
    { id: 'progress', metric: 'kills', op: 'increase', since: 'accept', labels: matches },
    {
      id: 'bow',
      metric: 'kills',
      op: 'increase',
      since: 'accept',
      labels: { ...matches, weapon: 'bow' },
    },
  ],
  alerts: [{ id: 'completed', view: 'progress', when: 'atLeast', threshold: 30, once: true }],
}
const plan = compileMetrics(hunter)
const kill = (n: number, weapon = 'sword', region = 'forest') =>
  increment('kills', { ...matches, region, weapon }, n)

test('the acceptance cut respects same-tick order, other regions, weapons, expiry and an exact inclusive goal', () => {
  const live = plan.create('hunter')
  assert.equal(live.read('progress'), null)
  live.commit(2, [kill(18), mark('accept', 1), kill(1, 'sword', 'cave'), kill(12, 'bow')])
  assert.deepEqual(live.values, { forest: 30, progress: 12, bow: 12 })
  assert.deepEqual(live.baseline('progress'), { view: 'progress', tick: 2, generation: 1, total: 18 })
  live.commit(2e6)
  assert.deepEqual(live.history('kills'), [])
  const copy = plan.restore(JSON.parse(JSON.stringify(live.snapshot())))
  assert.deepEqual(copy.values, live.values)
  const events: MetricEvent[] = []
  copy.observe((x) => events.push(...x.events))
  copy.commit(3e6, [kill(18)])
  assert.deepEqual(events, [{ id: 'completed', value: 30, generation: 1, tick: 3e6, sequence: 1 }])
  assert.deepEqual(copy.lastEvent('completed'), events[0])
  const restored = plan.restore(copy.snapshot())
  restored.observe((x) => events.push(...x.events))
  restored.commit(4e6, [kill(1)])
  assert.equal(events.length, 1)
  assert.deepEqual(restored.lastEvent('completed'), events[0])
  restored.commit(5e6, [mark('accept', 2)])
  assert.equal(restored.read('progress'), 0)
  assert.equal(restored.lastEvent('completed'), null)
  restored.commit(6e6, [kill(31)])
  assert.equal(events.length, 2)
  assert.equal(events[1].generation, 2)
})
test('invalid marks and writes roll back the entire cut, concurrent quest generations cannot be confused', () => {
  const s = plan.create('hunter')
  s.commit(1, [mark('accept', 1), kill(18)])
  const before = s.snapshot()
  for (const batch of [[kill(5), mark('accept', 1)], [mark('typo', 3)], [mark('accept', 2), kill(-1)]]) {
    assert.equal(s.tryCommit(4, batch).ok, false)
    assert.deepEqual(s.snapshot(), before)
  }
  const invalid = structuredClone(before)
  invalid.baselines[0].total = 19
  assert.equal(plan.tryRestore(invalid).ok, false)
  invalid.baselines.pop()
  assert.equal(plan.tryRestore(invalid).ok, false)
  s.commit(4, [mark('accept', 3), kill(30)])
  assert.equal(s.lastEvent('completed')?.value, 30)
})
test('a monotone total proves its completion history without imposing that constraint on a gauge', () => {
  const s = plan.create('hunter')
  s.commit(0, [mark('accept', 1), kill(31)])
  const complete = s.snapshot()
  const missing = structuredClone(complete)
  missing.fired.length = 0
  assert.equal(plan.tryRestore(missing).ok, false)
  for (const value of [30.5, 32]) {
    const forged = structuredClone(complete)
    forged.fired[0].value = value
    assert.equal(plan.tryRestore(forged).ok, false)
  }
  const unaccepted = structuredClone(complete)
  unaccepted.baselines = []
  unaccepted.fired[0].generation = 0
  assert.equal(plan.tryRestore(unaccepted).ok, false)
  s.commit(1, [mark('accept', 2)])
  assert.equal(plan.restore(s.snapshot()).lastEvent('completed'), null)
  const totalPlan = compileMetrics({
    ...hunter,
    alerts: [
      { id: 'first', view: 'forest', when: 'above', threshold: 0 },
      { id: 'already', view: 'forest', when: 'atLeast', threshold: 0 },
    ],
  })
  const a = totalPlan.create('hunter')
  a.commit(0, [kill(2)])
  assert.equal(totalPlan.restore(a.snapshot()).lastEvent('already'), null)
  const wrong = structuredClone(a.snapshot())
  wrong.fired[0].sequence = 2
  assert.equal(totalPlan.tryRestore(wrong).ok, false)
})
test('a strict threshold fires only on rising edges, honors cooldown and preserves its last event through restore', () => {
  const watch = compileMetrics({
    version: 1,
    scope: 'world',
    clock: 'simulation',
    instruments: [gauge('population')],
    views: [{ id: 'city', metric: 'population', op: 'max' }],
    alerts: [{ id: 'crowded', view: 'city', threshold: 1000, when: 'above', cooldown: 2 }],
  })
  let s = watch.create('West')
  const events: MetricEvent[] = []
  s.observe((x) => events.push(...x.events))
  ;[1010, 990, 1000, 1010, 1020, 950].forEach((v, i) => s.commit(i, [setGauge('population', v)]))
  assert.equal(events.length, 1)
  s = watch.restore(s.snapshot())
  s.observe((x) => events.push(...x.events))
  s.commit(6, [setGauge('population', 1020)])
  s.commit(7, [setGauge('population', 1000)])
  s.commit(2e6 + 3, [setGauge('population', 1020)])
  assert.deepEqual(
    events.map((e) => [e.sequence, e.tick]),
    [
      [1, 3],
      [2, 2000003],
    ],
  )
})
test('a failed notification is an effect failure, never a second completion after a reconnect', () => {
  const s = plan.create('A')
  const stop = s.observe(() => {
    throw Error('paint')
  })
  const notices: MetricEvent[] = []
  s.observe((x) => notices.push(...x.events))
  const result = s.tryCommit(1, [mark('accept', 1), kill(30)])
  assert.ok(!result.ok && result.error.context.committed)
  stop()
  s.commit(2, [kill(1)])
  assert.equal(notices.length, 1)
  assert.equal(s.read('progress'), 31)
})
