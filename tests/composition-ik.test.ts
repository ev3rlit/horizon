import assert from 'node:assert/strict'
import test from 'node:test'
import { declarationWriter, declarationSource } from '../packages/engine/src/authoring'
import {
  joint,
  offset,
  slide,
  drive,
  skeleton,
  space,
  channel,
  track,
  keyframe,
  clip,
  rig,
  compileRig,
  compileRigResult,
  twoBone,
  reach,
  constrain,
  constrainResult,
  type JointPose,
  type Constraint,
} from '../packages/engine/src/animation'
import {
  seconds,
  err,
  ok,
  issue,
  type Result,
  type SourcePath,
} from '../packages/engine/src/composition'
import { quantity } from '../packages/engine/src/units'

function take<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function error(r: Result<unknown>, code: string, path: SourcePath) {
  if (r.ok) assert.fail(code)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  assert.deepEqual(r.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(r.error)), r.error)
  return r.error
}
function close(actual: readonly number[], expected: readonly number[], eps = 1e-12) {
  assert.equal(actual.length, expected.length)
  for (let i = 0; i < actual.length; i++)
    assert.ok(Math.abs(actual[i] - expected[i]) <= eps, JSON.stringify({ actual, expected }))
}

const scene = space('Workshop', 'm')
const m = (v: number) => quantity('m', v)
const slideX = (from: number, to: number) =>
  clip(channel('travel', track('m', keyframe(seconds(0), m(from)), keyframe(seconds(1), m(to)))))
const target = joint('Handle', null, slide('x', drive('travel', 'm')))
const arm = (upper = 1, lower = 1) =>
  skeleton(
    scene,
    joint('Lamp', 'Wrist', offset('m', 0.2, 0, 0)),
    joint('Sleeve', 'Shoulder', offset('m', 0, 0.1, 0)),
    joint('Dial', 'Elbow', offset('m', 0.2, 0, 0)),
    joint('Elbow', 'Shoulder', offset('m', upper, 0, 0)),
    joint('Wrist', 'Elbow', offset('m', lower, 0, 0)),
    joint('Shoulder', null),
    target,
  )
const hinge = twoBone('Shoulder', 'Elbow', 'Wrist', 'y')
const action = reach(hinge, 'Handle', 'clamp')
const swing = rig(arm(), slideX(0, 4))
const motion = constrain(swing, action)

test('Two rigid links point toward a moving goal, with a signed pole and attached children on all three joints', () => {
  const plan = compileRig(motion)
  const baseline = compileRig(swing)
  assert.deepEqual(plan.rest, baseline.rest)
  assert.equal(swing.constraints, undefined)
  assert.deepEqual(take(constrainResult(ok(swing), ok([action]))), motion)
  const absent = err(issue('asset.missing', { path: ['file'] }))
  assert.deepEqual(constrainResult(swing, absent), absent)
  const pose: JointPose<typeof swing.skeleton> = take(plan.read(0.25))
  const h = Math.sqrt(0.75)
  close(pose.joints.Shoulder.position, [0, 0, 0])
  close(pose.joints.Elbow.position, [0.5, h, 0])
  close(pose.joints.Wrist.position, [1, 0, 0])
  close(pose.joints.Handle.position, [1, 0, 0])
  close(pose.joints.Sleeve.position, [-0.1 * h, 0.05, 0])
  close(pose.joints.Dial.position, [0.6, 0.8 * h, 0])
  close(pose.joints.Lamp.position, [1.1, -0.2 * h, 0])
  close(pose.joints.Shoulder.rotation, [0, 0, 0.5, h])
  close(pose.joints.Wrist.rotation, [0, 0, -0.5, h])
  const opposite = compileRig(
    constrain(swing, reach(twoBone('Shoulder', 'Elbow', 'Wrist', [0, -2, 0]), 'Handle')),
  )
  close(take(opposite.read(0.25)).joints.Elbow.position, [0.5, -h, 0])
  const trace = take(plan.trace(0.25))
  assert.deepEqual(trace.pose, pose)
  assert.deepEqual(trace.constraints, [
    { index: 0, kind: 'reach', status: 'reached', distance: 1, minimum: 0, maximum: 2, residual: 0 },
  ])
  assert.equal(Object.isFrozen(trace.constraints[0]), true)
  assert.deepEqual(take(plan.read(0.25)), pose)
  const plain = take(baseline.read(0.25))
  close(plain.joints.Wrist.position, [2, 0, 0])
  if (false) {
    // @ts-expect-error All references are local to this skeleton.
    constrain(swing, reach(hinge, 'Unknown'))
    // @ts-expect-error A joint from a different chain is unavailable.
    constrain(swing, reach(twoBone('Root', 'Elbow', 'Wrist', 'y'), 'Handle'))
    // @ts-expect-error A policy has to describe the unreachable case.
    reach(hinge, 'Handle', 'stretch')
  }
})
test('At the inner and outer reach limits, clamping and rejection preserve lengths and the last committed frame', () => {
  const reject = compileRig(constrain(swing, reach(hinge, 'Handle')))
  const buffer = take(reject.readInto(reject.createBuffer(), 0.25))
  const copy = structuredClone(buffer)
  const failed = error(reject.readInto(buffer, 0.75), 'animation.unreachable', [
    'constraints',
    0,
    'target',
  ])
  assert.equal(failed.kind, 'rejection')
  assert.equal(failed.phase, 'runtime')
  assert.equal(failed.context.distance, 3)
  assert.deepEqual(buffer, copy)
  assert.equal(take(reject.readInto(buffer, 0.5)), buffer)
  assert.deepEqual(take(reject.read(0)).joints.Wrist.position, [0, 0, 0])
  const solver = compileRig(motion)
  const far = take(solver.trace(1))
  assert.deepEqual(far.constraints, [
    { index: 0, kind: 'reach', status: 'clamped', distance: 4, minimum: 0, maximum: 2, residual: 2 },
  ])
  close(far.pose.joints.Elbow.position, [1, 0, 0])
  close(far.pose.joints.Wrist.position, [2, 0, 0])
  close(far.pose.joints.Handle.position, [4, 0, 0])
  for (const [a, b] of [
    [2, 1],
    [1, 2],
  ]) {
    const unequal = compileRig(constrain(rig(arm(a, b), slideX(0, 4)), action))
    for (const x of [0, 0.25, 1, 3, 4]) {
      const x1 = Math.min(3, Math.max(1, x))
      const {
        pose,
        constraints: [result],
      } = take(unequal.trace(x / 4))
      close(pose.joints.Wrist.position, [x1, 0, 0])
      close(pose.joints.Elbow.position, [x1 === 3 ? a : a > b ? a : -a, 0, 0])
      assert.equal(result.minimum, 1)
      assert.equal(result.maximum, 3)
      assert.equal(result.residual, Math.abs(x - x1))
      assert.equal(result.status, result.residual ? 'clamped' : 'reached')
    }
  }
})
test('A target that crosses the shoulder and a parallel pole have a deterministic solution independent of seek history', () => {
  const alignment = twoBone('Shoulder', 'Elbow', 'Wrist', 'x')
  const build = () => compileRig(constrain(rig(arm(), slideX(-2, 2)), reach(alignment, 'Handle')))
  const plan = build()
  for (const t of [0.5, 1, 0.25, 0, 0.499999, 0.500001, 0.5, 0.1, 0.8, 0.5]) {
    const pose = take(plan.read(t))
    assert.deepEqual(pose, take(build().read(t)))
    const { Elbow, Wrist } = pose.joints
    close(Wrist.position, [4 * t - 2, 0, 0])
    close([Math.hypot(...Elbow.position), Math.hypot(...Elbow.rotation)], [1, 1])
    close([Math.hypot(...Wrist.position.map((n, i) => n - Elbow.position[i]))], [1])
    assert.deepEqual(JSON.parse(JSON.stringify(pose)), pose)
  }
})
test('Goal dependencies schedule an attached handle before the other arm, independently of constraint grouping', () => {
  const other = rig(
    skeleton(
      arm(),
      joint('R', null, offset('m', 0.8, -0.5, 0)),
      joint('S', 'R', offset('m', 1, 0, 0)),
      joint('T', 'S', offset('m', 1, 0, 0)),
    ),
    slideX(0, 4),
  )
  const follow = reach(twoBone('R', 'S', 'T', 'z'), 'Lamp', 'clamp')
  const grouped = constrain(constrain(other, follow), action)
  assert.deepEqual(grouped, constrain(other, [follow, action]))
  const plan = compileRig(grouped)
  assert.deepEqual(
    plan.constraints.map((row) => [row.index, row.after]),
    [
      [1, []],
      [0, [1]],
    ],
  )
  const second = compileRig(constrain(other, action, follow))
  for (const t of [0, 0.25, 0.3, 0.5, 0.75, 1]) {
    const result = take(plan.trace(t))
    const { Lamp, T } = result.pose.joints
    close(T.position, Lamp.position)
    assert.deepEqual(result.pose, take(second.read(t)))
    assert.deepEqual(
      result.constraints.map((x) => x.index),
      [1, 0],
    )
  }
  error(compileRigResult(constrain(other, follow, reach(hinge, 'T'))), 'animation.constraintCycle', [
    'constraints',
    0,
    'target',
  ])
  error(compileRigResult(constrain(other, action, action)), 'animation.constraintConflict', [
    'constraints',
    1,
    'chain',
    'root',
  ])
  error(
    compileRigResult(constrain(other, action, reach(twoBone('Elbow', 'Wrist', 'Lamp', 'y'), 'Handle'))),
    'animation.constraintConflict',
    ['constraints', 1, 'chain', 'root'],
  )
})
test('Invalid references and geometry retain authored paths through serialization. Degenerate frames do not poison later samples', () => {
  const check = (constraint: Constraint, code: string, path: SourcePath) => {
    const data = { ...swing, constraints: [constraint] }
    for (const format of ['json', 'yaml'] as const) {
      const text = take(declarationWriter(format)(data))
      const file = declarationSource(text, format)
      const issue = error(compileRigResult(take(file.read())), code, ['constraints', 0, ...path])
      assert.equal(issue.phase, 'compile')
      const [match] = file.diagnose(issue)
      assert.equal(match.match, 'exact')
    }
  }
  check(reach(hinge, 'Missing'), 'animation.joint', ['target'])
  check(reach(twoBone('Missing', 'Elbow', 'Wrist', 'y'), 'Handle'), 'animation.joint', ['chain', 'root'])
  check(reach(twoBone('Shoulder', 'Wrist', 'Elbow', 'y'), 'Handle'), 'animation.chain', [
    'chain',
    'hinge',
  ])
  check(reach(hinge, 'Lamp'), 'animation.constraintCycle', ['target'])
  check(reach(twoBone('Shoulder', 'Elbow', 'Wrist', [0, 0, 0]), 'Handle'), 'animation.axis', [
    'chain',
    'pole',
  ])
  const telescoping = skeleton(
    scene,
    joint('Shoulder', null),
    joint('Elbow', 'Shoulder', slide('x', drive('travel', 'm'))),
    joint('Wrist', 'Elbow', offset('m', 1, 0, 0)),
    joint('Handle', null, offset('m', 1, 0, 0)),
  )
  const plan = compileRig(constrain(rig(telescoping, slideX(0, 2)), action))
  error(plan.read(0), 'animation.zeroLength', ['constraints', 0, 'chain', 'hinge'])
  close(take(plan.read(0.5)).joints.Wrist.position, [1, 0, 0])
})

test('A delayed failure in the second hand cannot publish a half-updated frame or corrupt the next seek', () => {
  const both = rig(
    skeleton(
      arm(),
      joint('Other', null, offset('m', -0.7, 0, 0)),
      joint('Hinge', 'Other', offset('m', 1, 0, 0)),
      joint('Palm', 'Hinge', offset('m', 1, 0, 0)),
    ),
    slideX(0, 4),
  )
  const grasp = reach(twoBone('Other', 'Hinge', 'Palm', 'y'), 'Lamp')
  const source = constrain(both, grasp, action)
  const plan = compileRig(source)
  const output = take(plan.readInto(plan.createBuffer(), 0.25))
  const previous = structuredClone(output)
  for (const result of [plan.readInto(output, 1), plan.read(1), plan.trace(1)]) {
    const failure = error(result, 'animation.unreachable', ['constraints', 0, 'target'])
    assert.equal(failure.context.distance, 0.7 + 2.2)
    assert.deepEqual(output, previous)
  }
  const again = take(plan.readInto(output, 0.125))
  const fresh = compileRig(source)
  assert.deepEqual(again, take(fresh.readInto(fresh.createBuffer(), 0.125)))
})
