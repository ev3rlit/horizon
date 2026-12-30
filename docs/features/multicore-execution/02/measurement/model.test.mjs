// All durations here are constructed values, not engine timings.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  gates,
  budget,
  clockGuard,
  control,
  decision,
  design,
  envelope,
  plan,
  pressure,
  remaining,
} from './model.mjs'

const constant = (x, n = 100) => Array(n).fill(x)
const latency = (x, y, health = 'clear', uncertainty = 250) =>
  envelope('p95', constant(x), constant(y), health, uncertainty)
const good = latency(100000, 100000)
const bad = latency(100000, 109000)
const unknown = latency(100000, 100000, 'busy')
function blocks(n, ab = () => good, ba = ab) {
  return Array.from({ length: n }, (_, i) => {
    const pairs = [
      { ...ab(i), block: i + 1, order: 'AB' },
      { ...ba(i), block: i + 1, order: 'BA' },
    ]
    return i % 2 ? pairs.reverse() : pairs
  }).flat()
}
test('fixed family, no finite symmetric interval with five pairs and no alpha recycling', () => {
  assert.equal(plan.conditions.length, 9)
  assert.deepEqual(design(5), { n: 5 })
  assert.equal(design(20).both < 0.8, true)
  assert.equal(design(23).needed, 19)
  assert.equal(design(23).coverage, 1 - (36 * (1 + 23 + 253 + 1771 + 8855)) / 2 ** 23)
  assert.equal(Array.from({ length: 23 }, (_, i) => design(i + 1)).find((r) => r.both >= 0.8).n, 23)
})
test('a single tiny step cannot admit a coarse clock, missing or mostly zero clocks stop', () => {
  const empty = constant(0, 8192)
  const check = (consecutive) => clockGuard({ empty, consecutive })
  assert.equal(check([1, ...constant(5000, 8191)]), null)
  assert.equal(check(empty), null)
  assert.equal(check([...constant(100, 127), ...constant(0, 8065)]), null)
  assert.equal(check(constant(50, 8191)), null)
  assert.equal(check(constant(250, 8192)), 250)
  assert.equal(clockGuard({ consecutive: constant(33, 8192), empty: constant(84, 8192) }), 84)
  assert.equal(clockGuard({ consecutive: constant(33, 8192), empty: constant(251, 8192) }), null)
})
test('match milliseconds to microseconds across all cores and fail closed on incomplete counters', () => {
  const w = { ms: 1000, cores: 10, allMs: 10000, busyMs: 5000, ownUs: 2000000 }
  assert.equal(pressure(w), 'clear')
  assert.equal(pressure({ ...w, ownUs: 1999999 }), 'busy')
  assert.equal(pressure({ ...w, ownUs: 0 }), 'busy')
  for (const missing of [
    { ms: 999 },
    { allMs: 9499 },
    { ownUs: undefined },
    { ownUs: 6000000 },
    { cores: 0 },
    { busyMs: -1 },
  ]) {
    assert.equal(pressure({ ...w, ...missing }), 'unknown')
  }
})
test('idle padding cannot hide an execution burst, and neither window can be omitted or reversed', () => {
  const raw = { ms: 350, cores: 10, allMs: 3500, busyMs: 3150, ownUs: 350000 }
  const padded = { ...raw, ms: 1000, allMs: 10000 }
  assert.equal(pressure(padded), 'clear')
  assert.equal(pressure(raw, padded), 'busy')
  assert.equal(pressure(raw), 'unknown')
  assert.equal(pressure(undefined, padded), 'unknown')
  assert.equal(pressure({ ...raw, allMs: 3300 }, padded), 'unknown')
  assert.equal(pressure(raw, { ...padded, busyMs: 3140 }), 'unknown')
  assert.equal(pressure(raw, { ...padded, ownUs: 349999 }), 'unknown')
  const quiet = { ...raw, busyMs: 1200 }
  assert.equal(pressure(quiet, padded), 'clear')
  assert.equal(pressure(quiet, { ...padded, busyMs: 5000 }), 'busy')
})
test('p95 is per arm, sum for speed includes checkpoints 21 and 85, no zero medians', () => {
  const slow = constant(10000)
  slow[20] = slow[84] = 510000
  assert.deepEqual(envelope('speed', slow, constant(10000), 'clear', 10).raw, [2000000, 1000000])
  assert.deepEqual(envelope('p95', slow, constant(10000), 'clear', 10).raw, [10000, 10000])
  const many = constant(5000, 500)
  many.fill(6000, 474)
  assert.deepEqual(envelope('p95', many, constant(8000, 500), 'clear', 10).raw, [8000, 6000])
  for (const input of [constant(0), constant(10000, 99), constant(250), constant(NaN)]) {
    assert.throws(() => envelope('p95', input, constant(10000), 'clear', 10))
  }
  for (const invalid of [null, 0, -1, 251, 1.5])
    assert.throws(() => latency(5000, 5000, 'clear', invalid))
})
test('same-path guards are symmetric and require four in EACH order, even if eight of ten pass', () => {
  assert.equal(control(blocks(4)), 'continue')
  assert.equal(control(blocks(5, (i) => (i === 0 ? bad : good))), 'stable')
  assert.equal(
    control(
      blocks(
        5,
        (i) => (i < 2 ? unknown : good),
        () => good,
      ),
    ),
    'unstable',
  )
  assert.equal(control(blocks(2, () => latency(110000, 100000))), 'unstable')
  assert.equal(control(blocks(2, () => latency(5000, 5000))), 'unstable')
  assert.equal(control(blocks(5, () => latency(5000, 5000, 'clear', 100))), 'stable')
})
test('exact inclusive boundary with guard on both arms, no float truncation', () => {
  const score = (b, metric = 'p95') =>
    decision(
      metric,
      blocks(23, () => b),
    ).status
  assert.equal(score(latency(100250, 104750)), 'pass')
  assert.equal(score(latency(100250, 104751)), 'inconclusive')
  assert.equal(score(latency(100000, 105000)), 'inconclusive')
  assert.equal(score(latency(100000, 106000)), 'miss')
  const speed = (x) => envelope('speed', constant(x), constant(99750), 'clear', 250)
  assert.equal(score(speed(150250), 'speed'), 'pass')
  assert.equal(score(speed(150249), 'speed'), 'inconclusive')
  assert.equal(score(speed(145000), 'speed'), 'miss')
})
test('four unknowns can widen the bound, a fifth blocks the verdict, never omit a pair', () => {
  for (const [item, status] of [
    [good, 'pass'],
    [bad, 'miss'],
  ]) {
    assert.equal(
      decision(
        'p95',
        blocks(23, (i) => (i < 4 ? unknown : item)),
      ).status,
      status,
    )
    assert.equal(
      decision(
        'p95',
        blocks(23, (i) => (i < 5 ? unknown : item)),
      ).status,
      'inconclusive',
    )
  }
  const mixed = decision(
    'p95',
    blocks(
      23,
      () => good,
      () => bad,
    ),
  )
  assert.deepEqual(mixed.verdicts, ['pass', 'miss'])
  assert.equal(mixed.status, 'inconclusive')
})
test('stop only for impossible decisions, never declare an early success or a failure', () => {
  assert.equal(decision('p95', blocks(22)).status, 'continue')
  assert.equal(
    decision(
      'p95',
      blocks(22, () => bad),
    ).status,
    'continue',
  )
  assert.equal(
    decision(
      'p95',
      blocks(4, () => unknown),
    ).status,
    'continue',
  )
  assert.equal(
    decision(
      'p95',
      blocks(5, () => unknown),
    ).status,
    'inconclusive',
  )
  assert.equal(
    decision(
      'p95',
      blocks(
        5,
        () => good,
        () => bad,
      ),
    ).status,
    'inconclusive',
  )
  assert.equal(
    decision(
      'p95',
      blocks(10, (i) => (i < 5 ? good : bad)),
    ).status,
    'inconclusive',
  )
})
test('reject partial blocks, double spending an order, stale blocks and extra comparisons', () => {
  const rows = blocks(2)
  assert.throws(() => decision('p95', rows.slice(1)))
  assert.throws(() => decision('p95', [rows[0], rows[0]]))
  assert.throws(() => decision('p95', rows.reverse()))
  assert.throws(() => decision('p95', blocks(24)))
  assert.throws(() => control(blocks(6)))
})
test('scenario ceilings retain every previous pair, including calibration and stopped pairs', () => {
  const caps = plan.conditions.map((c) => budget(c, c.host === 'node' ? 15 : 5))
  assert.deepEqual(
    caps.map((r) => r.cap),
    [73, 73, 73, 73, 83, 61, 61, 61, 61],
  )
  assert.equal(
    caps.reduce((a, c) => a + c.added, 810),
    1334,
  )
  const world = plan.conditions[4]
  const a = { id: 'slot1', role: 'AA', state: 'complete' }
  const partial = { id: 'slot2', role: 'BB', state: 'pending' }
  assert.deepEqual(remaining(world, 15, [a, partial]), {
    left: { AA: 9, BB: 9, AB: 46, trace: 2 },
    used: 17,
    stopped: true,
  })
  assert.throws(() => remaining(world, 15, [a, a]))
  assert.throws(() => remaining(world, 15, [partial, a]))
  assert.equal(remaining(world, 15, [{ ...a, state: 'stopped' }]).used, 16)
  assert.throws(() => remaining(plan.conditions[5], 5, [{ ...a, role: 'trace' }]))
  assert.throws(() =>
    remaining(
      world,
      15,
      Array.from({ length: 11 }, (_, i) => ({ ...a, id: String(i) })),
    ),
  )
})

test('100 worlds require both small controls and their own A/A and B/B, P2 is independent', () => {
  const [ex, serial, sync, division, profile, web] = plan.conditions
  const states = {}
  assert.equal(gates(web, null, states), 'clock')
  assert.equal(gates(web, 100, states), 'control-AA')
  assert.equal(gates(sync, 50, states), 'control-BB')
  states[serial.id + '/AA'] = 'stable'
  states[ex.id + '/AA'] = 'unstable'
  assert.equal(gates(ex, 50, states), 'withheld')
  assert.equal(gates(serial, 50, states), 'comparison')
  assert.equal(gates(division, 50, states), 'control-AA')
  assert.equal(gates(profile, 50, states), 'prerequisite')
  states[sync.id + '/BB'] = 'stable'
  assert.equal(gates(profile, 50, states), 'control-AA')
  states[profile.id + '/AA'] = 'stable'
  assert.equal(gates(profile, 50, states), 'control-BB')
  states[profile.id + '/BB'] = 'stable'
  assert.equal(gates(profile, 50, states), 'comparison')
})
