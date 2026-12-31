import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import * as lighting from '../../src/lighting/cache'
import { admission } from '../../src/lighting/cache-budget'

const { budget, memory } = JSON.parse(
  readFileSync(
    new URL(
      '../../../../docs/features/rendering/precomputed-lighting/fixtures/02/cases.json',
      import.meta.url,
    ),
    'utf8',
  ),
)
test('the main queue, delayed p95 estimates and timer absence gate production before the first job', () => {
  const costs = lighting.costWindow()
  const pool = lighting.cache<number>({ capacity: 4, targetMs: budget.refresh })
  const sample = { timer: true, pending: 0, jobMs: budget.perJob }
  assert.equal(pool.allowance({ ...sample, mainMs: costs.p95() }), 0)
  for (const [mainMs, pending, timer, expected] of budget.admission) {
    assert.equal(pool.allowance({ ...sample, mainMs, pending, timer }), expected)
  }
  for (let i = 0; i < 60; i++) costs.observe(i <= 3 ? 14 : 12)
  assert.equal(pool.allowance({ ...sample, mainMs: costs.p95() }), 0)
  assert.equal(costs.observe(NaN), false)
  assert.equal(costs.observe(-1), false)
  assert.equal(costs.p95(), 14)
  costs.observe(12)
  assert.equal(costs.count(), 60)
  assert.equal(pool.allowance({ ...sample, mainMs: costs.p95() }), 8)
  for (const jobMs of [0, NaN, -1, 2.1])
    assert.equal(pool.allowance({ ...sample, mainMs: 12, jobMs }), 0)
})

test('H6 distinguishes a full foreground from a job that cannot fit the remaining budget', () => {
  const idle = { timer: true, pending: 0 }
  assert.equal(admission(idle).reason, 'unmeasured')
  assert.equal(admission({ ...idle, mainMs: NaN }).reason, 'invalid')
  assert.equal(admission({ ...idle, mainMs: 8, targetMs: 0 }).reason, 'disabled')
  assert.equal(admission({ ...idle, mainMs: 14 }).reason, 'foreground')
  const short = admission({ ...idle, mainMs: 13.875 })
  assert.equal(short.reason, 'estimate')
  assert.equal(short.availableMs, 0.125)
  assert.equal(short.allowed, 0)
  assert.equal(admission({ ...idle, mainMs: 13.75 }).allowed, 1)
  assert.equal(admission({ ...idle, mainMs: 8, timer: false }).allowed, 1)
})

test('overload, fair recovery, merged demand and convergence leave a static cache idle', () => {
  const pool = lighting.cache<string>({ capacity: 4 })
  pool.demand('first', ['A', 'B', 'C'], 0)
  pool.demand('second', ['C', 'D'], 60)
  const submit = (time: number, mainMs: number) => {
    const max = pool.allowance({ mainMs, timer: false, pending: 0 })
    for (let i = 0; i < max; i++) {
      const address = pool.next(time)
      if (!address) break
      const ticket = pool.request(address)!
      const done = pool.pin(ticket)!
      for (let j = 0; j < 6; j++) assert.ok(pool.face(ticket, j))
      assert.ok(pool.complete(ticket, address))
      assert.deepEqual(pool.commit(time), [])
      done()
    }
    return pool.commit(time + 1).map((t) => t.cell)
  }
  assert.deepEqual(submit(61, 15), [])
  assert.equal(pool.stats(499).overdue, 0)
  assert.equal(pool.stats(500).overdue, 3)
  assert.deepEqual(submit(500, 10), ['A'])
  assert.deepEqual(submit(501, 10), ['C'])
  assert.deepEqual(submit(502, 10), ['B'])
  assert.deepEqual(submit(503, 10), ['D'])
  assert.equal(pool.stats(505).starved, 0)
  assert.equal(pool.stats(505).published, 4)
  assert.deepEqual(submit(8000, 8), [])
  assert.equal(pool.stats(8000).overdue, 0)
  pool.release('first')
  pool.release('second')
  assert.equal(pool.stats().slots, 0)
})

test('two eligible opportunities skipped for the oldest cell diagnose starvation', () => {
  const pool = lighting.cache<number>({ capacity: 3 })
  pool.demand('eye', ['old'], 0)
  pool.demand('eye', ['middle', 'new', 'old'], 100)
  assert.equal(pool.next(600), 'old')
  assert.ok(pool.request('middle'))
  assert.equal(pool.stats().starved, 0)
  assert.ok(pool.request('new'))
  assert.equal(pool.stats().starved, 1)
  assert.equal(pool.next(602), 'old')
})

test('one physical allocation can have two views, and replacement overlap is capped until final release', () => {
  const tracker = lighting.memoryBudget(memory.limit)
  const id = {}
  const releaseA = tracker.claim(id, memory.bytes[0])!
  const releaseB = tracker.claim(id, memory.bytes[0])!
  const releaseNext = tracker.claim({}, memory.bytes[0])!
  assert.equal(tracker.stats().bytes, memory.bytes[1])
  assert.throws(() => tracker.claim(id, 1))
  releaseA()
  assert.equal(tracker.claim({}, memory.bytes[0]), undefined)
  assert.equal(tracker.stats().rejections, 1)
  releaseB()
  const replace = tracker.claim({}, memory.bytes[0])!
  assert.equal(tracker.stats().peakBytes, memory.bytes[1])
  replace()
  releaseNext()
  assert.equal(tracker.stats().allocations, 0)
  assert.equal(tracker.stats().bytes, 0)
})

test('memory pressure never evicts a demanded slot. Releasing a view lets the next demand proceed', () => {
  const pool = lighting.cache<number>({ capacity: 2, slotBytes: 32, limitBytes: 32 })
  pool.demand('first', ['A'], 0)
  pool.demand('second', ['B'], 1)
  assert.ok(pool.request('A'))
  assert.equal(pool.next(1), undefined)
  assert.equal(pool.request('B'), undefined)
  assert.equal(pool.stats().reasons.pressure, 1)
  pool.release('first')
  assert.ok(pool.request('B'))
  assert.equal(pool.stats().peakBytes, 32)
  pool.release('second')
  assert.equal(pool.stats().bytes, 0)
})

test('a slow face suspends its own class only and expires after measured foreground recovery', async () => {
  const { submitCost, allowance } = await import('../../src/lighting/cache-budget')
  const history = submitCost()
  const budget = (part: number, mainMs = 11) =>
    allowance({ pending: 0, timer: true, mainMs, jobMs: history.estimate(part) })
  history.observe(2, 5.5)
  assert.equal(budget(2), 0)
  assert.ok(budget(3) > 0 && budget(6) > 0)
  for (let i = 0; i < 29; i++) history.advance()
  assert.equal(budget(2), 0)
  history.advance()
  assert.ok(budget(2) > 0)
  assert.equal(budget(2, 15), 0)
})

test('H6 sparse whole-frame queries do not pin work behind a startup spike or invent a GPU measurement', async () => {
  const { foregroundCost, allowance } = await import('../../src/lighting/cache-budget')
  const cost = foregroundCost()
  const allowed = (pending = 0) => allowance({ ...cost.sample(), pending })
  assert.equal(cost.observe(null, 20), true)
  assert.equal(allowed(), 0, 'before first completion')
  cost.complete(16.1)
  assert.equal(allowed(), 0)
  cost.complete(10.1)
  assert.equal(allowed(2), 0)
  assert.equal(allowed(), 1)
  assert.equal(cost.p95(), 20)
  cost.submitted()
  assert.equal(allowed(), 0)
  for (let i = 1; i < 59; i++) cost.observe(null, 15)
  assert.equal(allowed(), 0)
  cost.complete(9)
  assert.equal(allowed(), 1)
  assert.equal(cost.count(), 59)
  for (const bad of [-1, Number.NaN, Infinity]) {
    assert.equal(cost.observe(null, bad), false)
    assert.equal(cost.observe(bad, 11), false)
  }
  assert.equal(cost.count(), 59)
  cost.observe(null, 15)
  assert.equal(cost.count(), 60)
  assert.equal(cost.sample().timer, true)
  assert.equal(allowed(), 0, 'a populated upper bound can veto jobs')
  cost.observe(12, 15)
  assert.equal(cost.p95(), 12)
  assert.equal(cost.count(), 1)
  assert.equal(allowed(), 8)
  assert.equal(cost.delay(), 9)
  cost.observe(14, 16)
  assert.equal(allowed(), 0, 'a measured foreground overrun takes precedence')
  cost.complete(Number.NaN)
  assert.equal(cost.delay(), undefined)
  assert.equal(allowed(), 0)
})
