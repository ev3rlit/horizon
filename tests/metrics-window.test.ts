import assert from 'node:assert/strict'
import test from 'node:test'
import { compileMetrics, counter, increment, gauge, setGauge } from '../packages/engine/src/metrics'

test('rate rejects loss of integer precision before dividing a cross-series total', () => {
  const live = compileMetrics({
    version: 1,
    scope: 'world',
    clock: 'simulation',
    instruments: [counter('coins', { labels: ['zone'], retention: 10 })],
    views: [{ id: 'speed', metric: 'coins', op: 'rate', window: 10 }],
  }).create('West')
  live.commit(0, [increment('coins', { zone: 'hills' }, Number.MAX_SAFE_INTEGER)])
  const before = live.snapshot()
  assert.throws(() => live.commit(1, [increment('coins', { zone: 'port' })]), /metrics.overflow/)
  assert.deepEqual(live.snapshot(), before)
  live.advanceToTick(10e6, [increment('coins', { zone: 'port' }, 5)])
  assert.equal(live.read('speed'), 0.5)
})

test('moving sums cancel exactly across large magnitude changes, empty windows and JSON rebuilds', () => {
  const plan = compileMetrics({
    version: 1,
    scope: 'session',
    clock: 'simulation',
    instruments: [gauge('balance', { retention: 3 })],
    views: ['sum', 'avg', 'count'].map((op) => ({ id: op, op, metric: 'balance', window: 3 })),
  })
  const live = plan.create('bank')
  live.commit(0, [setGauge('balance', 1e20)])
  live.commit(1, [setGauge('balance', 0.25)])
  live.commit(2, [setGauge('balance', -1e20)])
  assert.deepEqual(live.values, { sum: 0.25, avg: 0.25 / 3, count: 3 })
  live.commit(3e6, [setGauge('balance', 1e20)])
  assert.deepEqual(live.values, { sum: 0.25, avg: 0.25 / 3, count: 3 })
  assert.deepEqual(live.values, plan.restore(live.snapshot()).values)
  live.commit(3e6 + 1)
  assert.deepEqual(live.values, { sum: 0, avg: 0, count: 2 })
  live.commit(6e6)
  assert.deepEqual(live.values, { sum: 0, avg: null, count: 0 })
})

test('sparse filtered windows agree with an independent log across delayed entry, compaction, rejection and restore', () => {
  const plan = compileMetrics({
    version: 1,
    clock: 'simulation',
    scope: 'world',
    instruments: [gauge('v', { labels: ['zone'], retention: 2 })],
    views: ['sum', 'avg', 'count'].map((op) => ({
      id: op,
      op,
      metric: 'v',
      window: 1.25,
      offset: 0.75,
      labels: { zone: 'cave' },
    })),
  })
  let seed = 109372
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0)
  let live = plan.create('East'),
    tick = 0
  const log: { tick: number; value: number }[] = []
  for (let i = 0; i < 1200; i++) {
    tick += [0, 1, 33333, 250000, 750000, 2e6][rand() % 6]
    const batch = Array.from({ length: rand() % 5 }, () => {
      const zone = rand() % 7 ? 'sea' : 'cave'
      const value = ((rand() % 1000) - 500) / 8
      if (zone === 'cave') log.push({ tick, value })
      return setGauge('v', value, { zone })
    })
    if (i % 11 === 0) {
      const previous = live.snapshot()
      assert.equal(live.tryCommit(tick, [...batch, setGauge('v', 2)]).ok, false)
      assert.deepEqual(live.snapshot(), previous)
    }
    live.commit(tick, batch)
    if (i % 29 === 0) live = plan.restore(JSON.parse(JSON.stringify(live.snapshot())))
    const active = log.filter((x) => x.tick > tick - 2e6 && x.tick <= tick - 750000)
    const sum = active.reduce((a, x) => a + x.value, 0)
    assert.deepEqual(
      live.values,
      { sum, count: active.length, avg: active.length ? sum / active.length : null },
      'batch ' + i,
    )
    const deadlines = log.flatMap((row) => [row.tick + 750000, row.tick + 2e6]).filter((t) => t > tick)
    assert.equal(live.nextTick, deadlines.length ? Math.min(...deadlines) : null)
  }
})
