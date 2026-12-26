import assert from 'node:assert/strict'
import test from 'node:test'
import {
  cameraValues,
  exposureOf,
  exposureValue,
  halton,
  jitterOffset,
  jitterPhases,
  projectPoint,
  sphereInFrustum,
} from '../src/scene/camera'
import {
  axisRotation,
  compose,
  decompose,
  lookAt,
  multiplyQuaternions,
  rotate,
  splitPosition,
  transform,
} from '../src/scene/math'
import type { Camera, Vec3 } from '../src/scene/types'

const near = (a: number, b: number, tolerance = 1e-9) =>
  assert.ok(Math.abs(a - b) <= tolerance, `${a} is not ${b}`)
const nearAll = (a: readonly number[], b: readonly number[], tolerance = 1e-9) => {
  assert.equal(a.length, b.length)
  a.forEach((v, i) => near(v, b[i], tolerance))
}
const camera: Camera = { position: [3, 2, 10], rotation: [0, 0, 0, 1], fov: Math.PI / 3, near: 0.1 }
const frame = {
  render: [200, 100],
  output: [400, 200],
  frame: 3,
  time: 5,
  delta: 1 / 60,
  jitter: false,
  previous: null,
} as const

test('exposure follows aperture, shutter and ISO', () => {
  near(exposureValue({ aperture: 1, shutter: 1, iso: 100 }), 0)
  near(exposureValue({ aperture: 16, shutter: 1 / 125, iso: 100 }), Math.log2(256 * 125))
  near(exposureValue({ aperture: 1, shutter: 1, iso: 200 }), -1)
  near(exposureOf({ aperture: 1, shutter: 1, iso: 100 }), 1 / 1.2)
  // A camera without settings uses sunny 16.
  near(exposureValue({}), exposureValue({ aperture: 16, shutter: 1 / 125, iso: 100 }))
})

test('jitter covers the pixel evenly and needs more phases when upscaling', () => {
  nearAll(
    [1, 2, 3, 4].map((i) => halton(i, 2)),
    [1 / 2, 1 / 4, 3 / 4, 1 / 8],
  )
  nearAll(
    [1, 2, 3].map((i) => halton(i, 3)),
    [1 / 3, 2 / 3, 1 / 9],
  )
  assert.equal(jitterPhases(100, 100), 8)
  assert.equal(jitterPhases(100, 200), 32)
  assert.equal(jitterPhases(200, 100), 8)
  const all = Array.from({ length: 32 }, (_, i) => jitterOffset(i, 32))
  assert.ok(all.flat().every((v) => v > -0.5 && v < 0.5))
  assert.equal(new Set(all.map(String)).size, 32)
  assert.deepEqual(jitterOffset(32, 32), jitterOffset(0, 32))
})

test('depth is 1 at the near plane and falls to 0 at infinity', () => {
  const { values } = cameraValues(camera, frame)
  near(projectPoint(values, [3, 2, 9.9]).depth, 1, 1e-9)
  near(projectPoint(values, [3, 2, 0]).depth, 0.01, 1e-9)
  assert.ok(projectPoint(values, [3, 2, -1e9]).depth < 1e-9)
})

test('UV starts at the top left', () => {
  const { values } = cameraValues(camera, frame)
  nearAll(projectPoint(values, [3, 2, 0]).uv, [0.5, 0.5])
  const [u, v] = projectPoint(values, [4, 3, 0]).uv
  assert.ok(u > 0.5 && v < 0.5)
  // The top of the image is half the vertical field of view above the centre.
  near(projectPoint(values, [3, 2 + 10 * Math.tan(Math.PI / 6), 0]).uv[1], 0)
})

test('jitter moves the picture by its UV offset', () => {
  const still = cameraValues(camera, frame).values
  const { values } = cameraValues(camera, { ...frame, jitter: true })
  const offset = jitterOffset(3, 32)
  nearAll(values.jitter as number[], [offset[0] / 200, offset[1] / 100])
  const a = projectPoint(still, [5, 1, -3]).uv
  const b = projectPoint(values, [5, 1, -3]).uv
  nearAll([b[0] - a[0], b[1] - a[1]], values.jitter as number[])
  // The stable matrix stays without it.
  nearAll(projectPoint(values, [5, 1, -3], 'stableViewProjection').uv, a)
})

test('the inverse matrix returns to camera relative space', () => {
  const turned = { ...camera, rotation: axisRotation([0.3, 1, 0.2], 0.7) }
  const { values } = cameraValues(turned, { ...frame, jitter: true })
  const point = [...rotate(turned.rotation, [1.5, -2, -30])] as [number, number, number]
  const clip = transform(values.viewProjection as number[], [...point, 1])
  const back = transform(values.inverseViewProjection as number[], clip)
  nearAll(
    back.slice(0, 3).map((v) => v / back[3]),
    point,
    1e-9,
  )
})

test('previous positions stay exact far from the origin', () => {
  const far: Vec3 = [4_000_000.125, 30, -7_000_000.5]
  const before = cameraValues({ ...camera, position: far }, frame)
  const now = cameraValues(
    { ...camera, position: [far[0] + 0.25, far[1], far[2] - 0.5] },
    { ...frame, frame: 4, previous: before.next },
  )
  nearAll(now.values.previousOffset as number[], [0.25, 0, -0.5])
  assert.equal(now.values.historyValid, 1)
  const point: Vec3 = [far[0] + 2, far[1] + 1, far[2] - 20]
  // Where the point is now, projected as the previous frame saw it.
  nearAll(
    projectPoint(now.values, point, 'previousViewProjection').uv,
    projectPoint(before.values, point).uv,
    1e-12,
  )
  // Only small numbers reach the shader.
  assert.ok((now.values.origin as number[]).every((v) => v >= 0 && v < 1024))
  const { cell, local } = splitPosition(far)
  nearAll(
    [0, 1, 2].map((i) => cell[i] * 1024 + local[i]),
    far,
  )
})

test('frustum planes keep what is visible', () => {
  const { planes } = cameraValues(camera, frame)
  assert.equal(planes.length, 6)
  // Planes are relative to the camera.
  assert.ok(sphereInFrustum(planes, [0, 0, -5], 0.1))
  assert.ok(sphereInFrustum(planes, [0, 0, -1e7], 0.1))
  assert.ok(!sphereInFrustum(planes, [0, 0, 5], 0.1))
  assert.ok(!sphereInFrustum(planes, [0, 10, -5], 0.1))
  assert.ok(sphereInFrustum(planes, [0, 10, -5], 8))
  assert.ok(!sphereInFrustum(planes, [-20, 0, -5], 1))
})

test('a camera turns towards its target', () => {
  for (const target of [
    [0, 0, -5],
    [4, 3, 2],
    [0, 9, 0],
    [0, -9, 0],
    [0, 0, 5],
  ] as Vec3[]) {
    const q = lookAt([0, 0, 0], target)
    const length = Math.hypot(...target)
    nearAll(
      rotate(q, [0, 0, -1]),
      target.map((v) => v / length),
      1e-12,
    )
    near(Math.hypot(...q), 1)
  }
  nearAll(rotate(lookAt([0, 0, 0], [5, 0, 0]), [0, 1, 0]), [0, 1, 0])
})

test('matrices split into position, rotation and scale', () => {
  const rotation = multiplyQuaternions(axisRotation([0, 1, 0], 1), axisRotation([1, 0, 0], -0.4))
  const m = compose([1, 2, 3], rotation, [2, 3, 0.5])
  const parts = decompose(m)!
  nearAll(compose(parts.position, parts.rotation, parts.scale), m, 1e-12)
  const mirrored = compose([1, 2, 3], rotation, [2, -3, 0.5])
  const back = decompose(mirrored)!
  nearAll(compose(back.position, back.rotation, back.scale), mirrored, 1e-12)
  const sheared = [1, 0, 0, 0, 0.5, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  assert.equal(decompose(sheared), null)
})
