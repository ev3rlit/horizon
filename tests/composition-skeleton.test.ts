import assert from 'node:assert/strict'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  skeleton,
  skeletonResult,
  joint,
  offset,
  slide,
  drive,
  turn,
  compileSkeleton,
  compileSkeletonResult,
  type JointPose,
  type PoseInputs,
  type JointStep,
  channel,
  clip,
  compileClip,
  keyframe,
  track,
  blendAt,
  blendTree,
  compileBlendTree,
} from '../packages/engine/src/animation'
import { space } from '../packages/engine/src/field'
import { convert, quantity, per } from '../packages/engine/src/units'
import { ok, err, issue, seconds, type Result } from '../packages/engine/src/composition'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function problem(r: Result<unknown>, code: string, path: (string | number)[]) {
  if (r.ok) assert.fail(code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  assert.deepEqual(r.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(r.error)), r.error)
  return r.error
}
function near(v: readonly number[], expected: readonly number[], eps = 2e-14) {
  assert.equal(v.length, expected.length)
  expected.forEach((n, i) => assert.ok(Math.abs(v[i] - n) < eps, JSON.stringify({ v, expected })))
}
const stage = space('Actor', 'm')
const deg = (n: number) => quantity('deg', n)
const m = (n: number) => quantity('m', n)
const knee = joint('Knee', 'Hip', offset('m', 0, -0.4, 0), turn('x', drive('bend', 'deg')))
const ankle = joint('Ankle', 'Knee', offset('m', 0, -0.3, 0))
const hip = joint(
  'Hip',
  null,
  offset('m', 0, 0.7, 0),
  slide('y', drive('height', 'm')),
  turn('x', drive('lift', 'rad')),
)
const leg = skeleton(skeleton(stage, ankle, knee), hip)
const input: PoseInputs<typeof leg> = {
  lift: quantity('rad', -Math.PI / 2),
  bend: deg(90),
  height: m(0.1),
}

test('Out-of-order rigid joints compose local offsets and rotations in a named space, with immutable results and explicit pose contracts', () => {
  for (const definition of [
    leg,
    JSON.parse(JSON.stringify(leg)),
    parse(stringify(leg, { aliasDuplicateObjects: false })),
  ]) {
    const plan = compileSkeleton(definition)
    assert.deepEqual(plan.order, ['Hip', 'Knee', 'Ankle'])
    assert.deepEqual(
      plan.inputs.map(({ id, unit }) => [id, unit]),
      [
        ['bend', 'deg'],
        ['height', 'm'],
        ['lift', 'rad'],
      ],
    )
    near(plan.rest.joints.Ankle.position, [0, 0, 0])
    assert.equal(Object.isFrozen(plan.rest.joints.Hip.rotation), true)
    assert.deepEqual(plan.rest.space, stage)
    const result = value(plan.read(input))
    near(result.joints.Hip.position, [0, 0.8, 0])
    near(result.joints.Knee.position, [0, 0.8, 0.4])
    near(result.joints.Ankle.position, [0, 0.5, 0.4])
    near(result.joints.Knee.rotation, [0, 0, 0, 1])
    assert.ok(Object.isFrozen(result.joints.Ankle.position))
    assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
    assert.deepEqual(value(plan.read(input)), result)
  }
  const combined = value(skeletonResult(stage, ok([ankle, knee]), ok(hip)))
  assert.deepEqual(combined, leg)
  const labelled: JointPose<typeof leg> = value(compileSkeleton(combined).read(input))
  assert.deepEqual(labelled.space, stage)
  const absent = err(issue('rig.partMissing', { phase: 'validation', path: ['body'] }))
  problem(skeletonResult(stage, ankle, absent), 'rig.partMissing', ['body'])
})
test('A typed clip and a speed blend supply channels by name. An additional facial channel is ignored', () => {
  const source = (value: number) =>
    clip(
      channel('height', track('m', keyframe(seconds(0), m(0)), keyframe(seconds(1), m(0.1)))),
      channel(
        'smile',
        track(
          'normalized',
          keyframe(seconds(0), quantity('normalized', 0)),
          keyframe(seconds(1), quantity('normalized', 1)),
        ),
      ),
      channel('bend', track('deg', keyframe(seconds(0), deg(0)), keyframe(seconds(1), deg(90 * value)))),
      channel(
        'lift',
        track(
          'rad',
          keyframe(seconds(0), quantity('rad', 0)),
          keyframe(seconds(1), quantity('rad', (-value * Math.PI) / 2)),
        ),
      ),
    )
  const clipPlan = compileClip(source(1))
  const rig = compileSkeleton(leg)
  const speed = (n: number) => quantity('m/s', n)
  const blend = compileBlendTree(
    blendTree('m/s', blendAt(speed(0), source(0)), blendAt(speed(4), source(2))),
  )
  for (const t of [0, 0.25, 0.5, 0.75, 1, 8]) {
    const pose = value(clipPlan.read(t))
    const frame = value(rig.read(pose))
    assert.deepEqual(frame, value(rig.read(value(blend.read(t, speed(2))))))
    const x = Math.min(t, 1),
      angle = (x * Math.PI) / 2
    near(frame.joints.Ankle.position, [0, 0.4 + 0.1 * x - 0.4 * Math.cos(angle), 0.4 * Math.sin(angle)])
  }
  if (false) {
    // @ts-expect-error A length cannot be used as an angular pose input.
    rig.read({ ...input, bend: m(1) })
    // @ts-expect-error Missing pose channels have no implicit numeric defaults.
    rig.read({ height: m(0), bend: deg(10) })
    // @ts-expect-error A rotation must carry an angle.
    turn('y', drive('force', 'N'))
    // @ts-expect-error Use a named angular unit.
    turn('x', 1.5)
    // @ts-expect-error Movement is a length.
    slide('y', deg(0))
    // @ts-expect-error This part uses a different frame.
    skeleton(leg, skeleton(space('Other', 'm'), knee))
  }
})
test('Axis normalization supports tiny and large vectors. Rigid transform order and repeated inputs survive composition', () => {
  for (const size of [Number.MIN_VALUE, 1, Number.MAX_VALUE]) {
    const plan = compileSkeleton(
      skeleton(
        stage,
        joint('Mount', null, turn([0, 0, size], deg(90)), slide('x', convert(quantity('cm', 200), 'm'))),
        joint(
          'Wheel',
          'Mount',
          turn('z', drive('bank', 'deg')),
          turn('z', drive('bank', 'deg')),
          offset('m', 1, 0, 0),
        ),
      ),
    )
    assert.equal(plan.inputs.length, 1)
    near(plan.rest.joints.Mount.position, [0, 2, 0])
    near(value(plan.read({ bank: deg(45) })).joints.Wheel.position, [-1, 2, 0])
  }
})
test('Missing and cyclic parents, duplicate IDs, zero axes and inconsistent transform units report the original declaration path', () => {
  const check = (data: unknown, code: string, path: (string | number)[]) =>
    problem(compileSkeletonResult(data), code, path)
  check(skeleton(stage, ankle), 'animation.parent', ['joints', 0, 'parent'])
  check(skeleton(leg, knee), 'animation.duplicate', ['joints', 3, 'id'])
  const cycle = check(skeleton(stage, joint('Foot', 'Hip'), joint('Hip', 'Foot')), 'animation.cycle', [
    'joints',
    0,
    'parent',
  ])
  assert.deepEqual(cycle.context.cycle, ['Foot', 'Hip', 'Foot'])
  const bad = (...steps: JointStep[]) => skeleton(stage, joint('A', null, ...steps))
  const root = ['joints', 0, 'steps', 0]
  check(bad(turn([0, 0, 0], deg(30))), 'animation.axis', [...root, 'axis'])
  check(bad(offset('cm', 0, 0, 0)), 'unit.mismatch', [...root, 'unit'])
  check(bad(slide('x', drive('span', 'km'))), 'unit.mismatch', [...root, 'value', 'unit'])
  check(bad(turn('x', drive('a', 'deg')), turn('y', drive('a', 'rad'))), 'unit.mismatch', [
    'joints',
    0,
    'steps',
    1,
    'value',
    'unit',
  ])
  const angle = bad(turn('y', deg(90)))
  const forged = JSON.parse(JSON.stringify(angle))
  forged.joints[0].steps[0].value = quantity('s', 0.5)
  check(forged, 'unit.conversion', [...root, 'value', 'unit'])
  check(bad(slide('x', per(m(1), quantity('ratio', 0)))), 'math.divideByZero', [
    ...root,
    'value',
    'right',
  ])
  const conflict = skeletonResult(stage, JSON.parse(JSON.stringify(skeleton(space('World', 'm'), hip))))
  problem(conflict, 'animation.space', ['parts', 1, 'space', 'id'])
})
test('Invalid pose data and overflow have stable paths. A rejected frame does not affect the next sample', () => {
  const plan = compileSkeleton(JSON.parse(JSON.stringify(leg)))
  problem(plan.read({ ...input, lift: deg(-90) }), 'unit.mismatch', ['pose', 'lift', 'unit'])
  problem(plan.read({}), 'animation.missingInput', ['pose', 'bend'])
  const unsafe = compileSkeleton(
    skeleton(
      stage,
      joint('A', null, offset('m', Number.MAX_VALUE, 0, 0), slide('x', drive('step', 'm'))),
    ),
  )
  const error = problem(unsafe.read({ step: m(Number.MAX_VALUE) }), 'math.nonFinite', [
    'joints',
    0,
    'steps',
    1,
  ])
  assert.equal(error.phase, 'runtime')
  assert.equal(value(unsafe.read({ step: m(-Number.MAX_VALUE) })).joints.A.position[0], 0)
  let touched = false
  const foreign = {
    ...input,
    get lift() {
      touched = true
      return quantity('rad', 0)
    },
  }
  problem(plan.read(foreign), 'declaration.value', ['pose', 'lift'])
  assert.equal(touched, false)
  assert.deepEqual(value(plan.read(input)), value(compileSkeleton(leg).read(input)))
})

test('Fragment assembly validates the original kind, version and properties before flattening the hierarchy', () => {
  for (const change of [{ kind: 'array' }, { version: 2 }, { ignored: [] }]) {
    const fragment = JSON.parse(JSON.stringify({ ...leg, ...change }))
    for (const result of [skeletonResult(fragment), skeletonResult(stage, ok(fragment))]) {
      assert.equal(result.ok, false)
      if (!result.ok) {
        assert.equal(result.error.code, 'schema.invalid')
        assert.equal(result.error.path[0], 'parts')
      }
    }
  }
})
test('Supported identifiers keep their data semantics through plain objects and JSON', () => {
  const data = skeleton(
    stage,
    joint('constructor', null, slide('x', drive('toString', 'm'))),
    joint('toString', 'constructor', slide('y', drive('constructor', 'm'))),
  )
  const plan = compileSkeleton(data)
  const pose = value(plan.read({ toString: m(0.25), constructor: m(0.5) }))
  assert.deepEqual(pose.joints.toString.position, [0.25, 0.5, 0])
  assert.deepEqual(JSON.parse(JSON.stringify(pose)), pose)
})
