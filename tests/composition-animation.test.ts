import assert from 'node:assert/strict'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  above,
  add,
  compileGame,
  compileGameResult,
  component,
  derive,
  emit,
  entity,
  event,
  frequency,
  game,
  gameTime,
  multiply,
  onError,
  payload,
  recover,
  ref,
  restoreGame,
  seconds,
  set,
  when,
  type Result,
} from '../packages/engine/src/composition'
import { compileMotion, floorAt, verticalBody, withFloor } from '../packages/engine/src/domains'
import { quantity, range, convert, per, accelerationRange } from '../packages/engine/src/units'
import { cadence } from '../packages/engine/src/signals'
import {
  compileTrack,
  compileTrackResult,
  keyframe,
  track,
  trackResult,
  loop,
  pingPong,
  hold,
  linear,
  smoothStep,
  sampleTrack,
  trackSchema,
  type Track,
} from '../packages/engine/src/animation'

function value<T>(result: Result<T>) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function problem(result: Result<unknown>, code: string, path?: (string | number)[]) {
  if (result.ok) assert.fail(code)
  assert.equal(result.error.code, code, JSON.stringify(result.error))
  if (path) assert.deepEqual(result.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(result.error)), result.error)
  return result.error
}
function near(n: number, expected: number) {
  assert.ok(Math.abs(n - expected) < 1e-11, n + ' vs ' + expected)
}
const metres = (n: number) => quantity('m', n)
const start = keyframe(seconds(0), metres(0))
const segment = track('m', start, keyframe(seconds(1), convert(quantity('cm', 200), 'm'), hold()))
const arc = track(
  segment,
  keyframe(seconds(1.5), metres(4), smoothStep()),
  keyframe(seconds(2), metres(0)),
)
test('Keyframes compose as data. Piecewise interpolation, exact keys and boundaries survive text and random seeks', () => {
  assert.equal(segment.keys.length, 2)
  assert.deepEqual(arc, value(trackResult(segment, arc.keys.slice(2))))
  for (const input of [arc, trackSchema.parse(JSON.parse(JSON.stringify(arc))), parse(stringify(arc))]) {
    const plan = compileTrack(input)
    assert.deepEqual(plan.bounds, range('m', 0, 4))
    assert.equal(plan.duration, 2)
    for (const [at, expected] of [
      [1.75, 2],
      [1, 2],
      [1.499999, 2],
      [1.5, 4],
      [0, 0],
      [1.625, 3.375],
      [0.25, 0.5],
      [2, 0],
      [100, 0],
      [-1, 0],
    ]) {
      assert.deepEqual(value(plan.read(at)), metres(expected))
    }
  }
  if (false) {
    // @ts-expect-error Key units must match. Conversion is explicit.
    track('m', keyframe(seconds(1), quantity('cm', 100)))
    // @ts-expect-error Extending a track does not widen its unit.
    track(arc, keyframe(seconds(3), quantity('m/s', 1)))
    // @ts-expect-error A duration must be branded as seconds.
    keyframe(3, metres(0))
  }
})
test('Repeat and ping-pong project microsecond ticks exactly, including the turn, long seeks and negative pre-roll', () => {
  const a = keyframe(seconds(0), metres(1), linear())
  const b = keyframe(seconds(0.000007), metres(8))
  const path = track('m', a, b)
  assert.equal(value(compileTrack(path).read(0.000007)).value, 8)
  const cyclic = compileTrack(loop(path))
  const mirrored = compileTrack(pingPong(path))
  for (let i = -3; i < 200; i++) {
    for (const tick of [i, i + 86399000000]) {
      const index = BigInt(Math.max(0, tick))
      const phase = Number(index % 14n)
      near(value(cyclic.read(tick / 1e6)).value, 1 + Number(index % 7n))
      near(value(mirrored.read(tick / 1e6)).value, 1 + Math.min(phase, 14 - phase))
    }
  }
  assert.equal(value(cyclic.read(0.0000065)).value, 1)
  assert.equal(value(mirrored.read(0.0000065)).value, 8)
  assert.equal(value(cyclic.read(0.00000649)).value, 7)
})
test('Track sampling is a normal game expression. A landing starts the same animation at any render cadence and survives restore', () => {
  const clock = cadence('physics', frequency(60))
  const stone = compileMotion(
    withFloor(
      verticalBody('Stone', clock, {
        height: metres(2),
        gravity: quantity('m/s2', 4),
        accepts: accelerationRange(0, 10),
      }),
      floorAt(metres(0), range('m', -10, 10), 'land'),
    ),
  )
  const time = multiply(ref('started'), add(gameTime(), multiply(-1, ref('origin'))))
  const visual = entity(
    'Ripple',
    component('origin', 0),
    component('started', 0),
    derive('radius', sampleTrack(arc, time)),
    when(above(stone.grounded.source.ref, 0), set('origin', gameTime()), set('started', 1)),
  )
  const plan = compileGame(game(stone.entity, visual))
  assert.ok(plan.graph.operations.some((o) => o.id === 'animation.sample'))
  const events: number[] = []
  const run = plan.create({ onEmit: (o) => events.push(o.time) })
  const radius = ref('Ripple', 'radius')
  run.advanceTo(0.5)
  assert.equal(run.read(radius), 0)
  run.advanceTo(1)
  assert.equal(run.read(ref('Ripple', 'origin')), 1)
  const copy = restoreGame(JSON.parse(JSON.stringify(run.snapshot())))
  const expectedTrack = compileTrack(arc)
  for (let i = 0; i <= 240; i++) {
    const at = 1 + i / 120
    run.advanceTo(at)
    const expected = value(expectedTrack.read(i / 120))
    near(run.read(radius), expected.value)
    if (i % 17 === 0) {
      copy.advanceTo(at)
      assert.equal(copy.read(radius), run.read(radius))
    }
  }
  copy.advanceTo(3)
  assert.deepEqual(copy.snapshot(), run.snapshot())
  assert.deepEqual(events, [1])
  run.dispose()
  copy.dispose()
})
test('Tracks preserve the authored location of bad times, units, arithmetic and re-ordered keys', () => {
  const badOrder = track(segment, keyframe(seconds(1), metres(3)))
  for (const [doc, code, path] of [
    [badOrder, 'animation.order', ['keys', 2, 'at']],
    [
      track('m', keyframe(seconds(0.1), metres(1)), keyframe(seconds(1), metres(3))),
      'animation.origin',
      ['keys', 0, 'at'],
    ],
    [track(segment, keyframe(seconds(1.0000001), metres(0))), 'animation.precision', ['keys', 2, 'at']],
    [{ ...arc, unit: 'cm' }, 'unit.mismatch', ['keys', 0, 'value']],
    [
      track(
        'm/s',
        keyframe(seconds(0), quantity('m/s', 0)),
        keyframe(seconds(1), per(metres(2), quantity('s', 0))),
      ),
      'math.divideByZero',
      ['keys', 1, 'value', 'right'],
    ],
  ] as const) {
    problem(compileTrackResult(doc), code, [...path])
  }
  const invalid = compileGameResult(game(entity('Dome', derive('y', sampleTrack(badOrder, gameTime())))))
  problem(invalid, 'animation.order', [
    'entities',
    0,
    'components',
    0,
    'value',
    'options',
    'keys',
    2,
    'at',
  ])
  problem(compileTrack(arc).read(NaN), 'animation.time')
  const deck = compileGame(
    game(
      entity(
        'Dome',
        when(
          event('seek'),
          recover(emit('height', sampleTrack(arc, payload())), onError('animation.time', emit('range'))),
        ),
      ),
    ),
  )
  const run = deck.create()
  assert.equal(run.send('seek', Number.MAX_VALUE)[0].name, 'range')
  assert.equal(run.send('seek', 1.5)[0].value, 4)
  run.dispose()
})
test('Finite endpoints stay bounded under extreme differences and cannot be changed through the original declaration', () => {
  const large = Number.MAX_VALUE
  const source: Track<'m'> = track(
    'm',
    keyframe(seconds(0), metres(-large)),
    keyframe(seconds(1), metres(large)),
  )
  const input = JSON.parse(JSON.stringify(source))
  const plan = compileTrack(input)
  input.keys[0].value.value = 0
  assert.equal(value(plan.read(0.5)).value, 0)
  assert.equal(value(plan.read(0)).value, -large)
  assert.equal(value(plan.read(0.75)).value, large / 2)
  assert.deepEqual(plan.ir, source)
})

test('Dense columns agree with a scan of nonuniform keys and exact integer phases at 8192 independently chosen times', () => {
  let seed = 0x751891
  const draw = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0)
  const steps = [hold(), linear(), smoothStep()]
  let length = 0
  const oracle = Array.from({ length: 513 }, (_, i) => {
    if (i) length += 1 + (draw() % 2000000)
    return { tick: length, v: (draw() % 20001) - 10000, k: draw() % 3 }
  })
  const source = track(
    'm',
    oracle.map(({ tick, v, k }) => keyframe(seconds(tick / 1e6), metres(v), steps[k])),
  )
  const paths = [source, loop(source), pingPong(source)].map((t) => compileTrack(t))
  for (let i = 0; i < 8192; i++) {
    const at = i < oracle.length ? oracle[i].tick : draw() * 13
    for (const [n, plan] of paths.entries()) {
      let t = BigInt(at),
        d = BigInt(length)
      if (n === 1) t %= d
      if (n === 2) t = (t / d) % 2n === 0n ? t % d : d - (t % d)
      const p = Number(t)
      let j = 0
      while (j + 1 < oracle.length && oracle[j + 1].tick <= p) j++
      const a = oracle[j],
        b = oracle[j + 1]
      let expected = a.v
      if (b && a.k !== 0) {
        const u = (p - a.tick) / (b.tick - a.tick),
          w = a.k === 2 ? 3 * u * u - 2 * u ** 3 : u
        expected = (1 - w) * a.v + w * b.v
      }
      const actual = value(plan.read(at / 1e6)).value
      assert.ok(Math.abs(actual - expected) < 3e-11, JSON.stringify({ i, n, at, actual, expected }))
    }
  }
})
