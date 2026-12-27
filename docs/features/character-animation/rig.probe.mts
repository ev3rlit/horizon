// 01 evidence only. These probes use the current engine, without a v2 pose implementation.
import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import * as a from '../../../packages/engine/src/animation/index.ts'
// R7 only. These two helpers are internal to animation and NOT public API.
import { prepareConstraints } from '../../../packages/engine/src/animation/constraints.ts'
import { prepareSkeleton } from '../../../packages/engine/src/animation/skeleton.ts'
import { declarationSource, declarationWriter } from '../../../packages/engine/src/authoring.ts'
import { partial, pipe, seconds } from '../../../packages/engine/src/composition/index.ts'
import { compile, execute, inputs, math } from '../../../packages/engine/src/operation/index.ts'
import { quantity } from '../../../packages/engine/src/units/index.ts'
import { problem, value } from '../../../tests/support/operation.ts'

const frame = a.space('Body', 'm')
const m = (x: number) => quantity('m', x)
const deg = (x: number) => quantity('deg', x)
const key = (t: number, x: number) => a.keyframe(seconds(t), deg(x))
const angle = (x: number, y = x) => a.channel('swing', a.track('deg', key(0, x), key(1, y)))
const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-10, `${x} != ${y}`)
const upper = a.skeleton(frame, a.joint('Shoulder', null, a.turn('z', a.drive('swing', 'deg'))))
const lower = a.skeleton(frame, a.joint('Wrist', 'Shoulder', a.offset('m', 1, 0, 0)))
const limb = a.skeleton(lower, upper)

test('R1. Reverse fragments, bind, round trip, compare FK against analytical positions', () => {
  const motion = a.clip(angle(0, 90))
  const direct = a.rig(limb, motion)
  const reusable = partial(a.rig<typeof limb, typeof motion>, limb)
  assert.deepEqual(pipe(motion, reusable), direct)
  const fk = a.compileSkeleton(a.skeleton(upper, lower))
  const clip = a.compileClip(motion)
  for (const format of ['json', 'yaml'] as const) {
    const restored = value(declarationSource(value(declarationWriter(format)(direct)), format).read())
    const plan = value(a.compileRigResult(restored))
    assert.deepEqual(plan.order, ['Shoulder', 'Wrist'])
    const buffer = plan.createBuffer()
    for (const t of [0, 0.5, 1, 0.25]) {
      const pose = value(fk.read(value(clip.read(t))))
      assert.deepEqual(value(plan.read(t)), pose)
      const [x, y, z] = value(plan.readInto(buffer, t)).positions.slice(3, 6)
      near(x, Math.cos((t * Math.PI) / 2))
      near(y, Math.sin((t * Math.PI) / 2))
      near(z, 0)
    }
  }
  assert.equal(problem(a.compileSkeletonResult(lower)).code, 'animation.parent')
  assert.equal(problem(a.compileSkeletonResult(a.skeleton(limb, lower))).code, 'animation.duplicate')
  const cycle = a.skeleton(frame, a.joint('A', 'B'), a.joint('B', 'A'))
  assert.equal(problem(a.compileSkeletonResult(cycle)).code, 'animation.cycle')
  const external: a.Space = a.space('Bike', 'm')
  assert.equal(problem(a.skeletonResult(external, upper)).code, 'animation.space')
})

test('R2. A scalar channel can layer and add through Operation, but one drive affects both branches', () => {
  const schema = { base: z.number(), action: z.number(), weight: z.number(), delta: z.number() }
  const { base, action, weight, delta } = inputs(schema)
  const expr = math.add(math.blend(base, action, weight), math.multiply(delta, weight))
  const plan = value(compile(expr, { inputs: schema }))
  const walk = a.compileClip(a.clip(angle(0, 40)))
  const lift = a.compileClip(a.clip(angle(50, 70)))
  const other = a.joint('Branch', null, a.turn('z', a.drive('swing', 'deg')))
  const fk = a.compileSkeleton(a.skeleton(limb, other))
  assert.equal(fk.inputs[0].uses.length, 2)
  for (const [t, w, expected] of [
    [0.5, 0, 20],
    [0.5, 0.5, 45],
    [0.5, 1, 70],
    [0.75, 0, 30],
  ]) {
    const values = {
      base: value(walk.read(t)).swing.value,
      action: value(lift.read(0.5)).swing.value,
      weight: w,
      delta: 10,
    }
    const result = value(execute(plan, { inputs: values }))
    near(result, expected)
    const pose = value(fk.read({ swing: deg(result) }))
    near(pose.joints.Shoulder.rotation[2], Math.sin((expected * Math.PI) / 360))
    assert.deepEqual(pose.joints.Branch.rotation, pose.joints.Shoulder.rotation)
  }
  const leg = a.channel('step', a.track('deg', key(0, 0), key(1, 30)))
  const full = a.clip(angle(0), leg)
  const partialClip = a.clip(angle(90))
  const mismatch = a.blendTree('m', a.blendAt(m(0), full), a.blendAt(m(1), partialClip))
  assert.equal(problem(a.compileBlendTreeResult(mismatch)).code, 'animation.channelMissing')
  assert.equal(problem(a.compileClipResult(a.clip(full, partialClip))).code, 'animation.duplicate')
})

test('R3. Signed-angle interpolation and shortest-arc rotation give opposite wrist positions', () => {
  const axis = (end: number) =>
    a.blendTree('m', a.blendAt(m(0), a.clip(angle(170))), a.blendAt(m(1), a.clip(angle(end))))
  const readX = (end: number) =>
    value(a.compileRig(a.rig(limb, axis(end))).read(0, m(0.5))).joints.Wrist.position[0]
  near(readX(-170), 1)
  near(readX(190), -1)
  const track = a.compileTrack(a.track('deg', key(0, 170), key(1, -170)))
  near(value(track.read(0.5)).value, 0)
})

test('R4. Authored key precision and sampling precision are different contracts', () => {
  const at = (a0: number, a1: number) => a.track('deg', key(a0, 0), key(a1, 90))
  assert.equal(problem(a.compileTrackResult(at(0.25, 1))).code, 'animation.origin')
  const rounded = Math.fround(1 / 30)
  assert.equal(problem(a.compileTrackResult(at(0, rounded))).code, 'animation.precision')
  near(value(a.compileTrack(at(0, 1)).read(rounded)).value, 90 * 0.033333)
})

const arm = a.skeleton(
  frame,
  a.joint('Shoulder', null),
  a.joint('Elbow', 'Shoulder', a.offset('m', 1, 0, 0)),
  a.joint('Wrist', 'Elbow', a.offset('m', 1, 0, 0)),
  a.joint('Handle', null, a.slide('x', a.drive('targetX', 'm'))),
)
const chain = a.twoBone('Shoulder', 'Elbow', 'Wrist', 'y')
const guide = (x: number) =>
  a.clip(a.channel('targetX', a.track('m', a.keyframe(seconds(0), m(x)), a.keyframe(seconds(1), m(x)))))
const oneAxis = a.blendTree('m', a.blendAt(m(0), guide(0)), a.blendAt(m(4), guide(4)))
const reach = (policy: 'clamp' | 'reject') =>
  a.compileRig(a.constrain(a.rig(arm, oneAxis), a.reach(chain, 'Handle', policy)))

test('R5. External scalar reaches FK directly and IK via one declared blend axis only', () => {
  const fk = value(a.compileSkeleton(arm).read({ targetX: m(1) }))
  near(fk.joints.Handle.position[0], 1)
  near(fk.joints.Wrist.position[0], 2)
  const idle = a.constrain(a.rig(arm, guide(0)), a.reach(chain, 'Handle'))
  const missing = problem(a.compileRigResult({ ...idle, motion: a.clip(angle(0)) }))
  assert.equal(missing.code, 'animation.missingInput')
  assert.equal(missing.context.id, 'targetX')
  const invalid = (target: string) =>
    a.compileRigResult({ ...idle, constraints: [a.reach(chain, target)] })
  assert.equal(problem(invalid('BikeGrip')).code, 'animation.joint')
  assert.equal(problem(invalid('Wrist')).code, 'animation.constraintCycle')
  const ik = reach('clamp')
  const solved = value(ik.trace(0, m(1)))
  near(solved.pose.joints.Wrist.position[0], 1)
  near(solved.pose.joints.Elbow.position[1], Math.sqrt(3) / 2)
  const clipped = value(ik.trace(0, m(3)))
  assert.equal(clipped.constraints[0].status, 'clamped')
  near(clipped.constraints[0].residual, 1)
  const over = value(ik.trace(0, m(5)))
  near(over.pose.joints.Handle.position[0], 4)
  near(over.constraints[0].residual, 2)
})

test('R6. A rejected solve leaves the caller buffer intact and plans reject foreign buffers', () => {
  const a = reach('reject')
  const b = reach('reject')
  const first = value(a.readInto(a.createBuffer(), 0, m(1)))
  const copy = structuredClone(first)
  const second = value(a.readInto(a.createBuffer(), 0, m(2)))
  assert.notDeepEqual(first, second)
  assert.equal(problem(a.readInto(first, 0, m(3))).code, 'animation.unreachable')
  assert.equal(problem(b.readInto(first, 0, m(2))).code, 'animation.buffer')
  assert.deepEqual(first, copy)
  assert.deepEqual(value(a.readInto(first, 0, m(1))), copy)
})

test('R7. Internal seam only: drive XYZ from independent inputs before the existing IK solve', () => {
  const target = a.joint(
    'Grip',
    null,
    a.slide('x', a.drive('x', 'm')),
    a.slide('y', a.drive('y', 'm')),
    a.slide('z', a.drive('z', 'm')),
  )
  const source = a.skeleton(
    frame,
    arm.joints.filter((j) => j.id !== 'Handle'),
    target,
  )
  const fk = prepareSkeleton(a.skeletonSchema.parse(source))
  const ik = prepareConstraints([a.reach(chain, 'Grip', 'clamp')], fk.rows, fk.parents, fk.order, {
    space: frame,
    register: fk.register,
  })
  for (const [x, y, z] of [
    [1, 0, 0],
    [0, 1, 1],
    [5, 0, 0],
    [-0.5, 0, 0.5],
    [1, 0, 0],
  ]) {
    const values = fk.sample({ x: m(x), y: m(y), z: m(z) })
    const report: a.ConstraintResult[] = []
    fk.solve(values, fk.buffer)
    ik.apply(fk.buffer, values, report)
    const actual = fk.materialize(fk.buffer).joints.Wrist.position
    const distance = Math.hypot(x, y, z)
    const factor = Math.min(1, 2 / distance)
    near(report[0].residual, Math.max(0, distance - 2))
    for (const [i, coordinate] of [x, y, z].entries()) near(actual[i], factor * coordinate)
  }
})
