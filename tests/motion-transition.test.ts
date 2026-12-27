import { test } from 'node:test'
import assert from 'node:assert/strict'
import { animation, clip, type MotionMarker } from '@everlight/motion'

function move(x: number, speed: number, markers: MotionMarker[] = []) {
  return clip.define(
    1,
    {
      position: clip.track([
        { x: 0, y: x },
        { x: 1, y: x + speed },
      ]),
    },
    markers,
  )
}
const a = move(0, 2, [
  { id: 'plant', at: 0.25 },
  { id: 'before', at: 0.5 },
])
const b = move(2, 1, [
  { id: 'sync', at: 0.4 },
  { id: 'handoff', at: 0.5 },
  { id: 'plant', at: 0.75 },
  { id: 'end', at: 1 },
])
const c = move(-2, -2)
const { transition: step } = animation
test('The handoff point belongs to the target, shared contacts fire only once and reads are silent', () => {
  const initial = animation.crossfade(1, a, b, { start: 2, sync: ['sync'] })
  const read = step(initial, { kind: 'sample', at: 2.5 })
  assert.equal(read.state.at, 2)
  assert.equal(read.owner, 'to')
  assert.equal(read.value.position, 1.75)
  assert.equal(read.velocity.position, 3.75)
  assert.deepEqual(read.events, [])
  const full = step(initial, { kind: 'advance', at: 3 })
  assert.deepEqual(
    full.events.map((e) => [e.id, e.owner]),
    [
      ['plant', 'from'],
      ['handoff', 'to'],
      ['end', 'to'],
    ],
  )
  const half = step(initial, { kind: 'advance', at: 2.5 })
  assert.deepEqual([...half.events, ...step(half.state, { kind: 'advance', at: 3 }).events], full.events)
  assert.deepEqual(step(full.state, { kind: 'advance', at: 3 }).events, [])
  assert.deepEqual(
    step(full.state, { kind: 'advance', at: 2.25 }).events.map((e) => e.id),
    ['handoff', 'plant'],
  )
  assert.deepEqual(step(full.state, { kind: 'seek', at: 2 }).events, [])
})
test('Repeated interruption restarts from the composed value and derivative, including after JSON restore', () => {
  let state = animation.crossfade(1, a, b, { sync: ['sync'] })
  for (const [at, to] of [
    [0.25, c],
    [0.375, b],
  ] as const) {
    const before = step(state, { kind: 'sample', at })
    const switched = step(state, { kind: 'interrupt', at, to, duration: 0.5 })
    assert.deepEqual(switched.value, before.value)
    assert.deepEqual(switched.velocity, before.velocity)
    assert.equal(switched.state.interrupted?.at, at)
    const restored = step(JSON.parse(JSON.stringify(switched.state)), { kind: 'restore' })
    assert.deepEqual(restored.events, [])
    assert.deepEqual(restored.state, switched.state)
    assert.deepEqual(
      step(restored.state, { kind: 'advance', at: at + 0.125 }),
      step(switched.state, { kind: 'advance', at: at + 0.125 }),
    )
    state = restored.state
  }
  const end = step(state, { kind: 'advance', at: 1.375 })
  assert.equal(end.active, false)
  assert.equal(end.value.position, 3)
  assert.deepEqual(
    end.events.map((e) => e.id),
    ['before', 'handoff', 'end'],
  )
  assert.throws(() => step({ ...state, at: NaN }, { kind: 'restore' }))
})
test('Conditional fades honor linear easing, active rejection policy and instantaneous cuts', () => {
  const state = step(true, { duration: 1, easing: 'linear', policy: 'reject' }, a, b)
  assert.equal(step(state, { kind: 'sample', at: 0.25 }).weight, 0.25)
  assert.equal(step(false, { duration: 1 }, a, b).to.channels.position.keys[0].y, 0)
  assert.throws(() => step(state, { kind: 'interrupt', at: 0.25, to: c, duration: 0.5 }))
  assert.equal(step(state, { kind: 'interrupt', at: 1, to: c, duration: 0 }).value.position, -2)
  assert.throws(() => animation.crossfade(-1, a, b))
  assert.throws(() => animation.crossfade(1, a, clip.define(1, { other: a.channels.position })))
})
test('Sequence rescales marker times and owns a shared seam once', () => {
  const first = move(0, 2, [{ id: 'seam', at: 1 }])
  const second = move(2, 1, [
    { id: 'seam', at: 0 },
    { id: 'plant', at: 0.5 },
  ])
  const joined = animation.sequence([2, 4], [first, second])
  assert.equal(joined.duration, 6)
  assert.deepEqual(joined.markers, [
    { id: 'seam', at: 2 },
    { id: 'plant', at: 4 },
  ])
  assert.throws(() => animation.sequence([1], [first, second]))
  assert.throws(() => animation.sequence([0], [first]))
})

test('A seconds-to-ratio curve controls the blend weight and its velocity', () => {
  const ease = clip.track([
    { x: 0, y: 0 },
    { x: 0.5, y: 0.25 },
    { x: 1, y: 1 },
  ])
  const state = step(true, ease, a, b)
  const sample = step(state, { kind: 'sample', at: 0.5 })
  assert.equal(sample.weight, 0.25)
  assert.equal(sample.value.position, 1.375)
  assert.equal(sample.velocity.position, 4)
  assert.throws(() => step(true, clip.track(ease.keys, 's', 'm'), a, b))
  assert.throws(() =>
    step(
      true,
      clip.track([
        { x: 0, y: 0 },
        { x: 0.5, y: 2 },
        { x: 1, y: 1 },
      ]),
      a,
      b,
    ),
  )
})
