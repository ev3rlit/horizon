import assert from 'node:assert/strict'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  compilePlayhead,
  keyframe,
  playhead,
  playWhen,
  smoothStep,
  track,
} from '../packages/engine/src/animation'
import {
  at,
  compileGame,
  component,
  derive,
  entity,
  game,
  gameTime,
  frequency,
  ref,
  seconds,
  restoreGame,
  type Result,
} from '../packages/engine/src/composition'
import {
  animate,
  atTick,
  blend,
  cadence,
  convert,
  expose,
  inlet,
  observeSignal,
  signal,
} from '../packages/engine/src/signals'
import { normalized, quantity, range } from '../packages/engine/src/units'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function error(r: Result<unknown>, code: string, path: (string | number)[]) {
  if (r.ok) assert.fail(code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  assert.deepEqual(r.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(r.error)), r.error)
  return r.error
}
const clock = compilePlayhead(playhead('Dial', playWhen(at(seconds(0.25)))))
const arm = animate(
  track(
    'deg',
    keyframe(seconds(0), quantity('deg', 0), smoothStep()),
    keyframe(seconds(1), quantity('deg', 180)),
  ),
  clock.time,
)
const weight = signal(ref('View', 'mix'), normalized(), 'simulation')
const view = expose(entity('View', component('mix', 0.25)), weight)
const plan = compileGame(game(clock.entity, view))
const mixed = blend(arm, arm, weight)

test('Signals can be projected from immutable ECS observations without a target, timers or replay effects', () => {
  for (const source of [
    mixed,
    JSON.parse(JSON.stringify(mixed)),
    parse(stringify(mixed, { aliasDuplicateObjects: false })),
  ]) {
    const reader = value(observeSignal(plan, source))
    assert.deepEqual(reader.output, range('deg', 0, 180))
    assert.equal(reader.clock, 'simulation')
    assert.equal(reader.space, 'scalar')
    assert.deepEqual(reader.reads, ['Dial.elapsed', 'View.mix'])
    assert.equal(Object.isFrozen(reader.ir), true)
    assert.deepEqual(reader.ir, mixed)
    const run = plan.create()
    for (let frame = 0; frame <= 56; frame++) {
      run.advanceToTick(frame * 31250)
      const before = run.snapshot()
      const t = Math.min(1, Math.max(0, frame / 32 - 0.25))
      const expected = 180 * (t * t * (3 - 2 * t))
      for (const port of [run, restoreGame(JSON.parse(JSON.stringify(before)))]) {
        assert.equal(value(reader.evaluate(port)), expected)
      }
      assert.deepEqual(run.snapshot(), before)
    }
  }
})

test('A projection samples a duplicated address once per evaluation, keeps calls independent and checks bounds before blending', () => {
  const reader = value(observeSignal(plan, convert(mixed, 'rad')))
  const counts = { elapsed: 0, mix: 0 }
  const port = {
    read(target: { component: string }) {
      if (target.component === 'elapsed') return ++counts.elapsed / 4
      counts.mix++
      return 0.5
    },
  }
  assert.equal(value(reader.evaluate(port)), Math.PI * 0.15625)
  assert.equal(value(reader.evaluate(port)), Math.PI * 0.5)
  assert.deepEqual(counts, { elapsed: 2, mix: 2 })
  for (const invalid of [-0.1, 1.1, NaN, Infinity]) {
    const problem = error(
      reader.evaluate({
        read(target) {
          return target.component === 'mix' ? invalid : 0
        },
      }),
      'signal.outOfRange',
      ['steps', 1, 'weight', 'source'],
    )
    assert.equal(problem.phase, 'runtime')
    assert.equal(problem.kind, 'rejection')
  }
  const failed = error(
    reader.evaluate({
      read() {
        throw new Error('device')
      },
    }),
    'observation.read',
    ['source'],
  )
  assert.equal(failed.cause?.message, 'device')
  assert.equal(value(reader.evaluate(plan.create())), 0)
})

test('Read-only signals require a published output, an unchanged unit and no implicit sample-and-hold, including nested branches', () => {
  const raw = entity('Dial', derive('elapsed', gameTime()))
  error(observeSignal(compileGame(game(raw)), arm), 'signal.unpublished', ['source'])
  error(observeSignal(compileGame(game(view)), arm), 'signal.reference', ['source', 'ref'])
  const wrong = signal(ref('Dial', 'elapsed'), range('ms', 0, 10), 'simulation')
  error(observeSignal(compileGame(game(expose(raw, wrong))), arm), 'unit.mismatch', [
    'source',
    'range',
    'unit',
  ])
  const fixed = cadence('control', frequency(30))
  const lower = inlet(ref('View', 'mix'), normalized(), fixed)
  const write = compileGame(game(expose(entity('View', component('mix', 0)), lower)))
  error(observeSignal(write, signal(lower.ref, normalized(), fixed)), 'signal.direction', [
    'source',
    'direction',
  ])
  const a = signal(weight.source.ref, normalized(), fixed)
  error(observeSignal(plan, blend(a, a, atTick(fixed, weight))), 'signal.sampleRequiresState', [
    'steps',
    0,
    'weight',
    'steps',
    0,
  ])
  error(observeSignal(plan, atTick(fixed, mixed)), 'signal.sampleRequiresState', ['steps', 2])
  const bad = JSON.parse(JSON.stringify(mixed))
  bad.steps[1].other.source.range.min = 1
  error(observeSignal(plan, bad), 'signal.contract', ['steps', 1, 'other', 'source', 'range', 'min'])
})

test('A different run with a compatible published port is readable. A changed contract rejects before reading the wrong unit', () => {
  const reader = value(observeSignal(plan, arm))
  const raw = entity('Dial', derive('elapsed', gameTime()))
  const mismatch = expose(raw, signal(clock.time.source.ref, range('ms', 0, 10), 'simulation'))
  const other = compileGame(game(mismatch)).create()
  let reads = 0
  const failure = error(
    reader.evaluate({
      ir: other.ir,
      read() {
        reads++
        return 0
      },
    }),
    'observation.stale',
    ['source'],
  )
  assert.equal(failure.kind, 'rejection')
  assert.equal(failure.cause?.code, 'unit.mismatch')
  assert.equal(reads, 0)
  const compatible = compileGame(game(expose(raw, clock.time))).create()
  compatible.advanceTo(0.5)
  assert.equal(value(reader.evaluate(compatible)), 90)
})

test('Shallowly frozen host metadata cannot preserve a stale range or unit in the contract cache', () => {
  const reader = value(observeSignal(plan, arm))
  const ir = Object.freeze(structuredClone(plan.ir))
  const port = { ir, read: () => 0.5 }
  assert.equal(value(reader.evaluate(port)), 90)
  const source = ir.entities[0].components.find((c) => c.id === 'elapsed')!
  source.port!.range.unit = 'ms'
  const stale = error(reader.evaluate(port), 'observation.stale', ['source'])
  assert.equal(stale.cause?.code, 'unit.mismatch')
})
