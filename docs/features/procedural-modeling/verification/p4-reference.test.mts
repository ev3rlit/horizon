// Design controls for P4. These exercise existing interfaces and analytic references only.
// No production volume extraction, skinning, display readback or benchmark is performed.
import assert from 'node:assert/strict'
import test from 'node:test'
import { EngineFault } from '../../../../packages/engine/src/result.ts'
import { pointSchema, space as fieldSpace } from '../../../../packages/engine/src/field/index.ts'
import { fields } from '../../../../packages/rendering/src/features/field/fields.ts'
import {
  evaluateField,
  rasterizeField,
} from '../../../../packages/rendering/src/features/field/evaluate.ts'
import {
  boxSolid,
  compileModelSource,
  materializeModel,
  validateSolid,
  workshopV2,
} from '../../../../packages/engine/src/modeling/index.ts'
import {
  blendAt,
  blendTree,
  channel,
  clip,
  compileRigResult,
  drive,
  joint,
  keyframe,
  offset,
  rig,
  skeleton,
  space,
  track,
  turn,
} from '../../../../packages/engine/src/animation/index.ts'
import { seconds } from '../../../../packages/engine/src/composition/index.ts'
import { quantity } from '../../../../packages/engine/src/units/index.ts'
import { problem, value } from '../../../../tests/support/operation.ts'

test('P4-A: distinguish an XZ point, an XYZ query and a horizontal raster', () => {
  const point = { space: fieldSpace('metal', 'm'), x: 0, z: 0 }
  assert.ok(pointSchema.safeParse(point).success)
  assert.equal(pointSchema.safeParse({ ...point, y: 2 }).success, false)
  const altitude = fields.altitude()
  const read = evaluateField(altitude)
  assert.deepEqual([read(0, 0, 0), read(0, 2, 0)], [0, 2])
  const slice = rasterizeField(
    altitude,
    { columns: 2, rows: 2, spacing: 1, origin: [0, 0] },
    { height: 2 },
  )
  assert.deepEqual([...slice.data], [2, 2, 2, 2])
  const error = problem(
    compileModelSource(
      {
        kind: 'modeling.source',
        version: 1,
        id: 'orange',
        library: workshopV2.name,
        unit: 'm',
        angle: 'rad',
        seed: 42,
        program: {
          version: 1,
          compose: [{ use: 'distance.sphere@1', options: { id: 'ball', center: [0, 0, 0], radius: 1 } }],
        },
        outputs: ['ball'],
      },
      workshopV2,
    ),
  )
  assert.equal(error.code, 'schema.invalid')
  assert.deepEqual(error.path, ['program', 'compose', 0, 'use'])
})

test('P4-A: union preserves sign but not the interior distance of intersecting balls', () => {
  const a = (x: number) => Math.abs(x) - 1
  const b = (x: number) => Math.abs(x - 1) - 1
  assert.deepEqual([0, 1, 2].map(a), [-1, 0, 1])
  const points = [-0.5, 0.5, 1.5]
  const union = points.map((x) => Math.min(a(x), b(x)))
  assert.deepEqual(union, [-0.5, -0.5, -0.5])
  assert.deepEqual(
    points.map((x) => Math.max(a(x), -b(x))),
    [-0.5, 0.5, 0.5],
  )
  // The nearest exposed point from the midpoint is on the intersection circle.
  assert.ok(Math.abs(union[1]) < Math.sqrt(1 - 0.5 ** 2))
  assert.deepEqual(
    [0.125, 0.0625].map((h) => 1 + 3 / h),
    [25, 49],
  )
})

test('P4-B: drawable geometry can fail the closed solid check', () => {
  const box = boxSolid('b', [1, 1, 1])
  const solid = { ...box, faces: box.faces.slice(0, 1) }
  assert.throws(
    () => validateSolid(solid),
    (error) => {
      assert.ok(error instanceof EngineFault)
      assert.equal(error.data.code, 'model.openBoundary')
      assert.deepEqual(error.data.path, ['edges', 0])
      return true
    },
  )
  const out = value(
    materializeModel(
      [{ id: 'b', solid, color: '#ffffff', matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] }],
      0,
    ),
  )
  assert.equal(out.instances.length, 1)
})

test('P4-C: brush displacement at the axis, halfway, boundary and leaf attachment', () => {
  const shift = (y: number) => 0.04 * Math.max(0, 1 - Math.abs(y - 0.5) / 0.25) ** 2
  assert.deepEqual([0.5, 0.625, 0.75, 1.5].map(shift), [0.04, 0.01, 0, 0])
})

test('P4-D: a quarter turn and its linear blend change triangle bounds', () => {
  const rows = [0, 0.5, 1].map((w) => {
    const x = [0, 1 - w, 0 - w],
      y = [0, w, 1 - w]
    return [
      [x[1], y[1]],
      [Math.min(...x), Math.min(...y)],
      [Math.max(...x), Math.max(...y)],
    ]
  })
  assert.deepEqual(rows, [
    [
      [1, 0],
      [0, 0],
      [1, 1],
    ],
    [
      [0.5, 0.5],
      [-0.5, 0],
      [0.5, 0.5],
    ],
    [
      [0, 1],
      [-1, 0],
      [0, 1],
    ],
  ])
})

test('P4-E: existing rig order and pose agree with independently projected leaf centres', () => {
  const body = skeleton(
    space('Plant', 'm'),
    joint('Child', 'Root', offset('m', 0, 1, 0), turn('z', drive('bend', 'rad'))),
    joint('Root', null),
  )
  const flat = (angle: number) =>
    clip(
      channel(
        'bend',
        track(
          'rad',
          keyframe(seconds(0), quantity('rad', angle)),
          keyframe(seconds(1), quantity('rad', angle)),
        ),
      ),
    )
  const speed = (v: number) => quantity('m/s', v)
  const plan = value(
    compileRigResult(
      rig(body, blendTree('m/s', blendAt(speed(0), flat(0)), blendAt(speed(2), flat(Math.PI / 6)))),
    ),
  )
  assert.deepEqual(plan.order, ['Root', 'Child'])
  assert.deepEqual(plan.rest.joints.Child.position, [0, 1, 0])
  const buffer = plan.createBuffer()
  const pixels = [0, 1, 2].map((tick) => {
    const frame = value(plan.readInto(buffer, tick / 60, speed(tick)))
    const angle = (tick * Math.PI) / 12
    const [qx, qy, qz, qw] = frame.rotations.subarray(4, 8)
    assert.ok(Math.hypot(qx, qy, qz - Math.sin(angle / 2), qw - Math.cos(angle / 2)) < 1e-9)
    assert.deepEqual([...frame.positions.subarray(3, 6)], [0, 1, 0])
    const x = 0.625 * Math.cos(angle) - (17 / 12 - 1) * Math.sin(angle)
    const y = 1 + 0.625 * Math.sin(angle) + (17 / 12 - 1) * Math.cos(angle)
    return [Math.floor(640 + 144 * x), Math.floor(360 - 144 * (y - 1.5))]
  })
  assert.deepEqual(pixels, [
    [730, 372],
    [711, 350],
    [687, 335],
  ])
})
