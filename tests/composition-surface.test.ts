import assert from 'node:assert/strict'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  compileGame,
  component,
  entity,
  event,
  frequency,
  game,
  payload,
  ref,
  restoreGame,
  set,
  when,
  type Result,
  type Observers,
  type Output,
  type Simulation,
} from '../packages/engine/src/composition'
import {
  compileMotion,
  compileMotionResult,
  floorAt,
  verticalBody,
  withFloor,
} from '../packages/engine/src/domains'
import { axis, lattice, scalarField, space } from '../packages/engine/src/field'
import {
  bind,
  cadence,
  compileSignals,
  expose,
  inlet,
  lookup,
  signal,
  signals,
} from '../packages/engine/src/signals'
import { accelerationRange, normalized, quantity, range } from '../packages/engine/src/units'

const m = (v: number) => quantity('m', v)
const limits = range('m', -3000, 3000)
const terrain = (y: number, name?: string) => floorAt(m(y), limits, name)
const clock = (rate: number) => cadence('physics', frequency(rate))
const drop = (height: number, v: number, g: number, rate: number) =>
  verticalBody('Rock', clock(rate), {
    height: m(height),
    velocity: quantity('m/s', v),
    gravity: quantity('m/s2', g),
    accepts: accelerationRange(0, 100),
  })
const y = ref('Rock', 'height'),
  vy = ref('Rock', 'velocity'),
  ground = ref('Rock', 'floor'),
  onGround = ref('Rock', 'grounded')
function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function trace(create: (o: Observers) => Simulation) {
  const emitted: Output[] = []
  const run = create({ onEmit: (row) => emitted.push(row) })
  return {
    run,
    advance(to: number) {
      run.advanceTo(to)
      return emitted.splice(0)
    },
  }
}
function near(actual: number, expected: number, eps = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= eps, actual + ' vs ' + expected)
}
test('Adding a floor preserves free flight and publishes two extra ports only for a constrained body', () => {
  const source = drop(102, 0, 4, 60)
  const free = compileMotion(source)
  const resting = withFloor(source, terrain(100, 'land'))
  assert.equal(source.floor, undefined)
  assert.equal(free.floor, undefined)
  assert.equal(free.grounded, undefined)
  assert.deepEqual(
    free.entity.components.map((c) => c.id),
    ['height', 'velocity', 'gravity'],
  )
  const plan = value(compileMotionResult(resting))
  assert.deepEqual(plan.floor.ref, ground)
  assert.deepEqual(plan.grounded.source.ref, onGround)
  assert.deepEqual(
    plan.entity.components.slice(-2).map((c) => c.port?.direction),
    ['input', 'output'],
  )
  for (const doc of [resting, JSON.parse(JSON.stringify(resting)), parse(stringify(resting))]) {
    const { run, advance } = trace(compileGame(game(compileMotion(doc).entity)).create)
    assert.equal(run.read(onGround), 0)
    assert.deepEqual(advance(0.99), [])
    near(run.read(y), 102 - 2 * (59 / 60) ** 2)
    const { run: restored, advance: resume } = trace((o) =>
      restoreGame(JSON.parse(JSON.stringify(run.snapshot())), o),
    )
    const outputs = advance(1)
    assert.deepEqual(outputs, resume(1))
    assert.equal(outputs.length, 1)
    assert.equal(outputs[0].name, 'land')
    near(outputs[0].value, 4)
    assert.deepEqual([run.read(y), run.read(vy), run.read(onGround)], [100, 0, 1])
    const { run: saved, advance: replay } = trace((o) => restoreGame(run.snapshot(), o))
    assert.deepEqual(advance(4), [])
    assert.deepEqual(replay(4), [])
    assert.deepEqual(saved.snapshot(), run.snapshot())
    run.dispose()
    restored.dispose()
    saved.dispose()
  }
  if (false) {
    // @ts-expect-error surface elevation is a length
    floorAt(quantity('s', 1), limits)
    // @ts-expect-error a force interval cannot bound height
    floorAt(m(1), range('N', -10, 10))
  }
})
test('Contact reports exact incoming speed for early crossings, a returning launch, and zero acceleration', () => {
  for (const [h, v, g, speed] of [
    [0, -10, 9, 10],
    [2, -7, 3, Math.sqrt(61)],
    [0, 1, 10, 1],
    [0.4, -3, 0, 3],
    [1, 0, 8, 4],
  ]) {
    const body = compileMotion(withFloor(drop(h, v, g, 1), terrain(0, 'hit')))
    const { run, advance } = trace(compileGame(game(body.entity)).create)
    assert.equal(run.read(onGround), 0)
    const events = advance(5)
    assert.equal(events.length, 1)
    near(events[0].value, speed)
    assert.deepEqual([run.read(y), run.read(vy), run.read(onGround)], [0, 0, 1])
    run.dispose()
  }
  for (const [h, v, g, goal, grounded] of [
    [0, 0, 4, 0, 1],
    [0, 0, 0, 0, 1],
    [0, 2, 1, 1.5, 0],
    [2, 0, 0, 2, 0],
    [1, 0, 9, 0, 1],
  ]) {
    const body = compileMotion(withFloor(drop(h, v, g, 1), terrain(0)))
    const { run, advance } = trace(compileGame(game(body.entity)).create)
    assert.deepEqual(advance(1), [])
    assert.equal(run.read(y), goal)
    assert.equal(run.read(onGround), grounded)
    run.dispose()
  }
})
test('Half a microsecond resolves boundary drift without bringing a later crossing into this tick', () => {
  for (const delta of [0, 0.1e-6, 0.49e-6, 0.5e-6, 0.51e-6, 1e-6]) {
    const body = compileMotion(withFloor(drop(1 + delta, -1, 0, 1), terrain(0, 'impact')))
    const { run, advance } = trace(compileGame(game(body.entity)).create)
    const now = delta < 0.5e-6
    assert.equal(advance(1).length, now ? 1 : 0)
    near(run.read(y), now ? 0 : delta)
    assert.equal(advance(2).length, now ? 0 : 1)
    run.dispose()
  }
})
test('Raised terrain projects a resting body without a new impact. Lower terrain releases it and reports a second landing', () => {
  const body = compileMotion(withFloor(drop(2, 0, 4, 2), terrain(0, 'land')))
  const steps = space('Steps', 'm')
  const field = scalarField(lattice(steps, axis(0, 1, 2), axis(0, 1, 2)), 'm', [0, 1, 0, -1])
  const unit = range('m', 0, 1)
  const east = signal(ref('Probe', 'x'), unit, body.ir.clock, steps.id)
  const south = signal(ref('Probe', 'z'), unit, body.ir.clock, steps.id)
  const probe = expose(
    entity(
      'Probe',
      component('x', 0),
      component('z', 0),
      when(event('east'), set('x', payload())),
      when(event('south'), set('z', payload())),
    ),
    east,
    south,
  )
  const light = inlet(ref('Display', 'touch'), normalized(), body.ir.clock)
  const display = expose(entity('Display', component('touch', 0)), light)
  const plan = compileSignals(
    signals(
      'Control',
      game(body.entity, probe, display),
      bind(body.floor, lookup(field, east, south)),
      bind(light, body.grounded),
    ),
  )
  const { run, advance } = trace(plan.game.create)
  assert.equal(advance(1).length, 1)
  assert.equal(run.read(light.ref), 0)
  run.send('east', 1)
  assert.deepEqual(advance(1.5), [])
  assert.deepEqual([run.read(y), run.read(ground), run.read(light.ref)], [1, 1, 1])
  run.send('south', 1)
  assert.deepEqual(advance(2), [])
  assert.deepEqual([run.read(y), run.read(onGround), run.read(light.ref)], [0.5, 0, 1])
  const { run: restored, advance: resume } = trace((o) =>
    restoreGame(JSON.parse(JSON.stringify(run.snapshot())), o),
  )
  const events = advance(2.5)
  assert.deepEqual(events, resume(2.5))
  assert.equal(events.length, 1)
  near(events[0].value, 4)
  assert.deepEqual([run.read(y), run.read(onGround), run.read(light.ref)], [-1, 1, 0])
  assert.deepEqual(advance(3), [])
  assert.equal(run.read(light.ref), 1)
  restored.dispose()
  run.dispose()
})
test('Floor range and initial interpenetration name the original values and survive JSON', () => {
  const rock = drop(1, 0, 1, 10)
  const floor = terrain(2, 'hit')
  for (const [patch, code, path] of [
    [{}, 'motion.penetration', ['height']],
    [{ height: quantity('N', 0) }, 'unit.mismatch', ['floor', 'height']],
    [{ accepts: range('s', 0, 2) }, 'unit.mismatch', ['floor', 'accepts', 'unit']],
    [{ accepts: range('m', 1, 1) }, 'unit.range', ['floor', 'accepts', 'max']],
    [{ accepts: range('m', 0, 1) }, 'unit.outOfRange', ['floor', 'height']],
  ] as const) {
    const r = compileMotionResult({ ...rock, floor: { ...floor, ...patch } })
    if (r.ok) assert.fail(code)
    assert.equal(r.error.code, code)
    assert.deepEqual(r.error.path, path)
    assert.deepEqual(JSON.parse(JSON.stringify(r.error)), r.error)
  }
})

test('Fixed steps agree with an independent continuous ballistic solution across slopes, launches and rates', () => {
  let seed = 0x1f0352
  const draw = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32
  for (const rate of [1, 7, 24, 60, 120, 240]) {
    for (let i = 0; i < 32; i++) {
      const base = draw() * 5000 - 2500
      const height = base + 0.01 + 5 * draw()
      const gravity = 1 + draw() * 14,
        velocity = draw() * 10 - 5
      const speed = Math.sqrt(velocity ** 2 + 2 * gravity * (height - base))
      const t = (velocity + speed) / gravity
      const beat = Math.ceil((t - 0.5e-6) * rate)
      const at = (step: number) => Math.round((step * 1e6) / rate) / 1e6
      const plan = compileMotion(
        withFloor(drop(height, velocity, gravity, rate), terrain(base, 'impact')),
      )
      const { run, advance } = trace(compileGame(game(plan.entity)).create)
      const before = (beat - 1) / rate
      assert.deepEqual(advance(at(beat - 1)), [])
      near(run.read(y), height + velocity * before - 0.5 * gravity * before ** 2)
      near(run.read(vy), velocity - gravity * before)
      const events = advance(at(beat + 1))
      assert.equal(events.length, 1)
      assert.equal(events[0].time, at(beat))
      near(events[0].value, speed)
      assert.equal(run.read(y), base)
      assert.equal(run.read(vy), 0)
      run.dispose()
    }
  }
})
