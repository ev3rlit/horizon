import test from 'node:test'
import assert from 'node:assert/strict'
import { seconds, type Output } from '../packages/engine/src/composition'
import {
  music,
  stem,
  crossfade,
  onOutput,
  compileSoundtrack,
  soundtrack,
  compileMusicResult,
} from '../packages/engine/src/audio'

// On a unit sphere the normalized sum bisects the shorter arc. Repeated
// bisection is an independent reference for every dyadic time, with no
// trigonometry and no knowledge of the compiled transition table.
function bisect(left: number[], right: number[], at: number, span: number): number[] {
  if (at >= span) return right
  if (at === 0) return left
  const sum = left.map((v, i) => v + right[i])
  const length = Math.hypot(...sum)
  const middle = sum.map((v) => v / length)
  const half = span / 2
  if (at === half) return middle
  return at < half ? bisect(left, middle, at, half) : bisect(middle, right, at - half, half)
}
function generator(seed: number) {
  return (size: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor((seed / 2 ** 32) * size)
  }
}
const message = (tick: number, name: string): Output => ({
  time: tick / 1e6,
  name,
  entity: 'Town',
  rule: 'report',
  value: 1,
})

test('incoming signals interrupt arbitrary 2–32 stem crossfades without a jump or a power dip', (t) => {
  const random = generator(0xcab1e)
  let probes = 0,
    worst = 0,
    power = 0,
    total = 0
  for (const count of [2, 3, 7, 16, 32]) {
    const names = Array.from({ length: count }, (_, i) => 'Tone' + i)
    const axes = names.map((_, i) => names.map((_, j) => Number(i === j)))
    const span = 65536
    const definition = music(
      'Test',
      names.map(stem),
      names.map((id) => onOutput(id, crossfade(id, seconds(span / 1e6)))),
      onOutput('snap', crossfade(names[0], seconds(0))),
    )
    let from = axes[0],
      target = 0,
      start = 0,
      now = 0
    const events: Output[] = []
    const expected: { tick: number; gains: number[] }[] = []
    const read = (tick: number) => bisect(from, axes[target], tick - start, span)
    for (let i = 0; i < 1024; i++) {
      const next = random(count)
      const cut = random(32) === 0
      const gap = random(16) === 0 ? 0 : 1 + random(span + 4096)
      if (gap > 0)
        for (const dt of [0, random(gap), gap - 1])
          expected.push({ tick: now + dt, gains: read(now + dt) })
      now += gap
      events.push(message(now, cut ? 'snap' : names[next]))
      if (cut) {
        target = 0
        from = axes[0]
        start = now
      } else if (target !== next) {
        from = read(now)
        target = next
        start = now
      }
    }
    expected.push({ tick: now + span, gains: axes[target] })
    const plan = compileSoundtrack(soundtrack(definition, events))
    total += events.length
    for (let n = expected.length; n; n--) {
      const j = random(n),
        { tick, gains } = expected[j]
      expected[j] = expected[n - 1]
      const actual = plan.read(tick / 1e6)
      if (!actual.ok) assert.fail(JSON.stringify(actual.error))
      const output = actual.value.gains
      for (let k = 0; k < count; k++) {
        assert.ok(output[k] >= 0 && output[k] <= 1)
        worst = Math.max(worst, Math.abs(output[k] - gains[k]))
      }
      power = Math.max(power, Math.abs(output.reduce((s, x) => s + x * x, 0) - 1))
      probes++
    }
  }
  t.diagnostic(JSON.stringify({ events: total, probes, maxGainError: worst, maxPowerError: power }))
  assert.ok(worst < 2e-14 && power < 2e-14)
})

test('a one-tick fade can be cut by a different route to the current target', () => {
  const first = music(
    'Deck',
    stem('wind'),
    stem('rain'),
    onOutput('arrive', crossfade('rain', seconds(1))),
    onOutput('pour', crossfade('rain', seconds(0))),
    onOutput('dry', crossfade('wind', seconds(0.000001))),
  )
  const plan = compileSoundtrack(
    soundtrack(first, message(0, 'arrive'), message(210000, 'pour'), message(500000, 'dry')),
  )
  const mix = (at: number) => {
    const r = plan.read(at)
    if (!r.ok) assert.fail(r.error.code)
    return r.value.gains
  }
  assert.deepEqual(mix(0.21), [0, 1])
  assert.deepEqual(mix(0.5), [0, 1])
  assert.deepEqual(mix(0.500001), [1, 0])
  assert.equal(plan.duration, 0.500001)
  const excess = compileMusicResult(
    music(
      'Crowded',
      Array.from({ length: 33 }, (_, i) => stem('S' + i)),
    ),
  )
  assert.ok(!excess.ok)
  assert.equal(excess.error.code, 'music.capacity')
  assert.deepEqual(excess.error.path, ['parts', 32])
})

test('random recording edits produce the same plan, gains and route paths as clean compilation', (t) => {
  const random = generator(930)
  const score = music(
    'Walk',
    stem('wind'),
    stem('rain'),
    stem('gravel'),
    onOutput('leave', crossfade('wind', seconds(0.12))),
    onOutput('enter', crossfade('rain', seconds(0.35))),
    onOutput('turn', crossfade('gravel', seconds(0.4))),
  )
  let plan = compileSoundtrack(soundtrack(score)),
    now = 0
  let events: Output[] = []
  const choose = () => ['leave', 'enter', 'turn', 'other'][random(4)]
  for (let i = 0; i < 500; i++) {
    const cut = now > 0 && random(5) === 0 ? random(now) : now
    const keep = events.filter((m) => m.time <= cut / 1e6)
    now = cut + random(100001)
    const add = Array.from({ length: random(4) }, () => message(now, choose()))
    const edited = plan.branch(cut / 1e6, add)
    if (!edited.ok) assert.fail(JSON.stringify(edited.error))
    plan = edited.value
    events = keep.concat(add)
    const clean = compileSoundtrack(soundtrack(score, events))
    assert.deepEqual(plan.ir, clean.ir)
    assert.deepEqual(plan.transitions, clean.transitions)
    for (const tick of [cut, now, random(now), now + 200000, now + 1000000])
      assert.deepEqual(plan.read(tick / 1e6), clean.read(tick / 1e6))
  }
  t.diagnostic(JSON.stringify({ edits: 500, samples: 2500 }))
})
