import assert from 'node:assert/strict'
import test from 'node:test'
import { Quaternion, Vector3 } from 'three'
import {
  compileRig,
  compileRigResult,
  constrain,
  constrainResult,
  drive,
  joint,
  offset,
  skeleton,
  slide,
  space,
  turn,
  clip,
  channel,
  track,
  keyframe,
  twoBone,
  reach,
  rig,
  footIK,
  projectOn,
  alignToNormal,
  blendTree,
  blendAt,
} from '../packages/engine/src/animation'
import { quantity, convert } from '../packages/engine/src/units'
import { surface, scalarField, lattice, axis } from '../packages/engine/src/field'
import { seconds, ok, type Result, type SourcePath } from '../packages/engine/src/composition'
import { declarationWriter, declarationSource } from '../packages/engine/src/authoring'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function fault(r: Result<unknown>, code: string, path: SourcePath) {
  if (r.ok) assert.fail(code)
  assert.equal(r.error.code, code)
  assert.deepEqual(r.error.path, path)
  assert.deepEqual(JSON.parse(JSON.stringify(r.error)), r.error)
  return r.error
}
const deck = space('Deck', 'm')
const metres = (n: number) => quantity('m', n)
const tile = lattice(deck, axis(-2, 2, 2), axis(-2, 2, 2))
// h = x/4 - z/8 + 0.1, with a foot guide above the plane.
const floor = surface(scalarField(tile, 'm', [-0.15, 0.85, -0.65, 0.35]), metres(0.125))
const leg = skeleton(
  deck,
  joint('Hip', null, offset('m', 0, 1.45, 0)),
  joint('Knee', 'Hip', offset('m', 0, -1, 0)),
  joint('Foot', 'Knee', offset('m', 0, -1, 0), turn('y', quantity('deg', 35))),
  joint('Sole', 'Foot', offset('m', 0, -0.09, 0)),
  joint('Toe', 'Sole', offset('m', 0, 0, 0.15)),
  joint('Guide', null, offset('m', 0, 50, 0.375), slide('x', drive('stride', 'm'))),
)
const curve = (start: number, middle: number, end: number) =>
  track(
    'm',
    keyframe(seconds(0), metres(start)),
    keyframe(seconds(0.5), metres(middle)),
    keyframe(seconds(1), metres(end)),
  )
const gait = (distance = 0.34, lift = 0.252) =>
  clip(channel('stride', curve(-distance, 0, distance)), channel('lift', curve(0.09, lift, 0.09)))
const chain = twoBone('Hip', 'Knee', 'Foot', 'z')
const aim = reach(chain, 'Guide')
const goal = projectOn(aim, floor, drive('lift', 'm'))
const landing = footIK(aim, floor, drive('lift', 'm'))
const full = rig(leg, gait())
const speed = (n: number) => quantity('m/s', n)
const walking = rig(
  leg,
  blendTree('m/s', blendAt(speed(0), gait(0, 0.09)), blendAt(speed(2.75), gait())),
)
function close(p: readonly number[], expected: Vector3, tolerance = 1e-12) {
  const error = new Vector3(...p).distanceTo(expected)
  assert.ok(error <= tolerance, JSON.stringify({ p, expected, error }))
}
test('Foot IK is an ordinary projection followed by local normal alignment. Original constraints and the guide are unchanged', () => {
  assert.deepEqual(landing, alignToNormal(goal, 'y'))
  assert.ok(!('projection' in aim))
  assert.equal(goal.projection.alignment, undefined)
  const motion = constrain(full, landing)
  assert.deepEqual(value(constrainResult(ok(full), ok(landing))), motion)
  const fixed = footIK(aim, floor, convert(quantity('cm', 9), 'm'))
  const plan = compileRig(constrain(full, fixed))
  assert.equal(plan.bindings.length, 1)
  const locked = value(plan.trace(0.5))
  assert.equal(locked.contacts?.[0].clearance, 0.09)
  const raw = value(compileRig(constrain(full, goal)).read(0))
  const aligned = value(plan.read(0))
  assert.deepEqual(aligned.joints.Foot.position, raw.joints.Foot.position)
  assert.notDeepEqual(aligned.joints.Foot.rotation, raw.joints.Foot.rotation)
  assert.deepEqual(aligned.joints.Guide.position, [-0.34, 50, 0.375])
  assert.equal(full.constraints, undefined)
  assert.equal(Object.isFrozen(landing.projection), false)
  assert.equal(Object.isFrozen(floor.field), false)
})
test('Inclined stance, swing and speed blend agree with a plane equation and independent quaternion transforms on out-of-order seeks', () => {
  const plan = compileRig(constrain(walking, landing))
  const packed = plan.createBuffer()
  const normal = new Vector3(-0.25, 1, 0.125).normalize()
  assert.deepEqual(
    plan.bindings.map((b) => b.id),
    ['stride', 'lift'],
  )
  assert.deepEqual(plan.bindings[1].uses, [['constraints', 0, 'projection', 'clearance']])
  for (const speedValue of [0, 1.375, 2.75]) {
    const driver = speed(speedValue),
      weight = speedValue / 2.75
    for (let i = 0; i < 101; i++) {
      const t = ((i * 43) % 101) / 100
      const trace = value(plan.trace(t, driver))
      const { Hip, Knee, Foot, Sole, Toe, Guide } = trace.pose.joints
      const x = 0.34 * (2 * t - 1) * weight,
        z = 0.375
      const surfacePoint = new Vector3(x, x * 0.25 - z * 0.125 + 0.1, z)
      const raised = 0.162 * weight * (1 - Math.abs(2 * t - 1))
      const desired = surfacePoint.clone().addScaledVector(normal, raised + 0.09)
      const support = trace.contacts![0]
      assert.equal(support.index, 0)
      assert.equal(trace.constraints[0].status, 'reached')
      close(support.normal, normal)
      close(support.position, surfacePoint)
      close(support.goal, desired)
      close(Guide.position, new Vector3(x, 50, z))
      close(Foot.position, desired)
      close(Sole.position, surfacePoint.clone().addScaledVector(normal, raised))
      const up = new Vector3(0, 1, 0).applyQuaternion(new Quaternion(...Foot.rotation))
      close(up.toArray(), normal)
      const forward = new Vector3(...Toe.position).sub(new Vector3(...Sole.position))
      assert.ok(Math.abs(forward.dot(normal)) < 1e-12)
      assert.ok(Math.abs(forward.length() - 0.15) < 1e-12)
      for (const [a, b] of [
        [Knee, Hip],
        [Foot, Knee],
      ])
        assert.ok(
          Math.abs(new Vector3(...a.position).distanceTo(new Vector3(...b.position)) - 1) < 1e-12,
        )
      assert.ok(value(plan.readInto(packed, t, driver)) === packed)
      for (const [i, name] of packed.order.entries()) {
        assert.deepEqual(
          Array.from(packed.positions.subarray(3 * i, 3 * i + 3)),
          trace.pose.joints[name].position,
        )
        assert.deepEqual(
          Array.from(packed.rotations.subarray(4 * i, 4 * i + 4)),
          trace.pose.joints[name].rotation,
        )
      }
    }
  }
})
for (const format of ['json', 'yaml'] as const) {
  test(
    format + ' · a misplaced surface, mismatched unit and invalid up axis identify the precise source',
    () => {
      const motion = constrain(full, landing)
      const write = declarationWriter(format)
      const doc = declarationSource(value(write(motion)), format)
      assert.deepEqual(
        value(compileRig(value(doc.read())).read(0.25)),
        value(compileRig(motion).read(0.25)),
      )
      const key = ['constraints', 0, 'projection']
      const check = (path: SourcePath, replacement: unknown, code: string, expected = path) => {
        // Mutate the parsed document. The authoring DSL may share one frame
        // object between the skeleton and the surface.
        const input = structuredClone(value(doc.read()))
        const keys = [...key, ...path]
        const parent = keys.slice(0, -1).reduce<unknown>((o, k) => Reflect.get(o as object, k), input)
        assert.ok(Reflect.set(parent as object, keys.at(-1)!, replacement))
        const file = declarationSource(value(write(input)), format)
        const error = fault(compileRigResult(value(file.read())), code, [...key, ...expected])
        assert.equal(file.diagnose(error)[0].match, 'exact')
      }
      check(['surface', 'field', 'lattice', 'space', 'id'], 'Yard', 'field.space')
      check(['surface', 'radius', 'value'], 0, 'field.radius')
      check(['clearance'], metres(-0.1), 'animation.clearance', ['clearance', 'value'])
      check(['clearance', 'unit'], 'cm', 'unit.mismatch')
      check(['clearance', 'id'], 'missing', 'animation.missingInput')
      check(['alignment', 'axis'], [0, 0, 0], 'animation.axis')
    },
  )
}
test('A failed surface read or negative lift cannot publish a partial pose or poison a subsequent sample', () => {
  const outside = compileRig(constrain(rig(leg, gait(3)), landing))
  const buffer = outside.createBuffer()
  value(outside.readInto(buffer, 0.5))
  const before = buffer.positions.slice(),
    orientations = buffer.rotations.slice()
  const miss = fault(outside.readInto(buffer, 1), 'animation.surface', ['constraints', 0, 'target'])
  assert.equal(miss.cause?.code, 'field.outside')
  assert.deepEqual(miss.cause?.path, ['x'])
  assert.deepEqual(buffer.positions, before)
  assert.deepEqual(buffer.rotations, orientations)
  value(outside.readInto(buffer, 0.5))
  assert.deepEqual(buffer.positions, before)
  const below = compileRig(constrain(rig(leg, gait(0.34, -0.1)), landing))
  fault(below.read(0.5), 'animation.clearance', ['constraints', 0, 'projection', 'clearance'])
  assert.ok(below.read(0).ok)
})

test('Contact goals remain visible when a reach is clamped, and an aligned ankle cannot be the pivot of a second solve', () => {
  const far = surface(scalarField(tile, 'm', [-10, -10, -10, -10]), metres(0.2))
  const unreachable = footIK(aim, far, metres(0))
  const missing = compileRig(constrain(full, unreachable))
  const rejection = fault(missing.read(0.5), 'animation.unreachable', ['constraints', 0, 'target'])
  const limited = footIK(reach(chain, 'Guide', 'clamp'), far, metres(0))
  const trace = value(compileRig(constrain(full, limited)).trace(0.5))
  const desired = new Vector3(0, -10, 0.375)
  const contact = trace.contacts![0]
  const result = trace.constraints[0]
  assert.equal(result.status, 'clamped')
  close(contact.goal, desired)
  assert.equal(rejection.context.residual, result.residual)
  assert.ok(
    Math.abs(desired.distanceTo(new Vector3(...trace.pose.joints.Foot.position)) - result.residual) <
      1e-12,
  )
  const rotateFoot = reach(twoBone('Foot', 'Sole', 'Toe', 'x'), 'Guide', 'clamp')
  for (const edits of [
    [limited, rotateFoot],
    [rotateFoot, limited],
  ]) {
    fault(compileRigResult(constrain(full, edits)), 'animation.constraintConflict', [
      'constraints',
      1,
      'chain',
      'root',
    ])
  }
  const pointed = compileRig(constrain(full, projectOn(aim, floor, metres(0)), rotateFoot))
  assert.deepEqual(
    pointed.constraints.map((c) => c.after),
    [[], [0]],
  )
  assert.ok(pointed.read(0.5).ok)
})

test('A single contact solver handles oblique local axes and upside down feet at full extension', () => {
  const level = surface(scalarField(tile, 'm', [0, 0, 0, 0]), metres(0.05))
  const down = rig(
    skeleton(
      deck,
      joint('Hip', null, offset('m', 0, 2, 0)),
      joint('Knee', 'Hip', offset('m', 0, -1, 0)),
      joint('Foot', 'Knee', offset('m', 0, -1, 0)),
      joint('Guide', null),
    ),
    gait(),
  )
  for (const axis of [
    [0, -1, 0],
    [1, 3, -4],
    [-1, 1, 0],
  ] as const) {
    const aligned = footIK(aim, level, metres(0), axis)
    const pose = value(compileRig(constrain(down, aligned)).trace(0))
    const normal = new Vector3(...axis)
      .normalize()
      .applyQuaternion(new Quaternion(...pose.pose.joints.Foot.rotation))
    close(normal.toArray(), new Vector3(0, 1, 0))
    close(pose.pose.joints.Foot.position, new Vector3())
    assert.equal(Object.isFrozen(pose.contacts![0].goal), true)
  }
})
