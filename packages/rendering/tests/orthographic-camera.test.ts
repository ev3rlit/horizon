import assert from 'node:assert/strict'
import test from 'node:test'
import { basic, camera as portrait, codeOf, run, setup, uniformsOf } from './host-kit'
import { depthOfField } from '../src/features'
import { sceneHost } from '../src/host'
import { uniformValues } from '../src/device/recording'
import { viewLayout } from '../src/shader/layout'
import { clearDocument, meterHost, otherWorld } from './gpu/foundation.scene'
import { cameraValues, projectPoint, sphereInFrustum } from '../src/scene/camera'
import { transform, type Matrix } from '../src/scene/math'
import type { OrthographicCamera, Vec3 } from '../src/scene/types'
import { validateCamera } from '../src/scene/validate'

const camera: OrthographicCamera = {
  position: [2 ** 22, 0, 0],
  rotation: [0, 0, 0, 1],
  projection: 'orthographic',
  near: 0.5,
  far: 50,
  height: 8,
}
const frame = {
  render: [200, 100],
  output: [400, 200],
  frame: 3,
  time: 5,
  delta: 1 / 60,
  jitter: false,
  previous: null,
} as const
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`)
const eye = (x: number, y: number, z: number): Vec3 => [x + camera.position[0], y, z]

test('orthographic projection clips on all six planes and keeps constant apparent size', () => {
  const { values, planes } = cameraValues(validateCamera(camera), frame)
  near(projectPoint(values, eye(0, 0, -camera.near)).depth, 1)
  near(projectPoint(values, eye(0, 0, -camera.far)).depth, 0)
  for (const z of [1, 8, 16, 49]) {
    const p = projectPoint(values, eye(2, -1, -z))
    near(p.depth, (camera.far - z) / (camera.far - camera.near))
    near(p.uv[0], 0.625)
    near(p.uv[1], 0.625)
    assert.equal(p.w, 1)
  }
  for (const point of [
    [-9, 0, -1],
    [9, 0, -1],
    [0, 5, -1],
    [0, -5, -1],
    [0, 0, 0],
    [0, 0, -51],
  ] as Vec3[]) {
    assert.equal(sphereInFrustum(planes, point, 0.2), false)
    assert.equal(sphereInFrustum(planes, point, 1.01), true)
  }
  assert.throws(() => validateCamera({ ...camera, height: 0 }))
  assert.throws(() => validateCamera({ ...camera, far: camera.near }))
  assert.throws(() => validateCamera({ ...camera, far: Infinity }))
})

test('orthographic jitter inverts and previous UV survives a pan but a projection switch cuts history', () => {
  const first = cameraValues(camera, { ...frame, jitter: true })
  const { values } = first
  const point = projectPoint(values, eye(-2, 1, -8))
  const [u, v] = point.uv
  const inverted = transform(values.inverseViewProjection as Matrix, [
    2 * u - 1,
    1 - 2 * v,
    point.depth,
    1,
  ])
  inverted.forEach((value, i) => near(value, [-2, 1, -8, 1][i]))
  const next = { ...camera, position: eye(1, 0, 0) }
  const second = cameraValues(next, { ...frame, previous: first.next })
  const at = eye(0, 0, -16)
  near(projectPoint(second.values, at, 'previousViewProjection').uv[0], 0.5)
  near(projectPoint(second.values, at).uv[0], 0.5 - 1 / 16)
  assert.equal(second.values.historyValid, 1)
  const perspective = cameraValues(
    { position: next.position, rotation: next.rotation, fov: 1, near: 0.5 },
    { ...frame, previous: second.next },
  )
  assert.equal(perspective.values.historyValid, 0)
  assert.equal(cameraValues(camera, { ...frame, previous: perspective.next }).values.historyValid, 0)
})
test('switching projections cuts temporal history once and refuses unsupported passes before mutation', async () => {
  const { view, renderer, work } = setup()
  try {
    const main = await view()
    let next = run(main, 2)
    await main.update({
      camera: { ...camera, position: portrait.position, rotation: portrait.rotation },
    })
    next = run(main, 2, next)
    await assert.rejects(
      main.update({ document: { ...basic, features: [...basic.features, depthOfField()] } }),
      codeOf('render.projection'),
    )
    next = run(main, 1, next)
    await main.update({ camera: portrait })
    run(main, 2, next)
    assert.deepEqual(
      work('temporal.resolve').map((job) => uniformsOf(job).valid_history[0]),
      [0, 1, 0, 1, 1, 0, 1],
    )
  } finally {
    renderer.dispose()
  }
})
for (const compute of [false, true]) {
  test(`orthographic view and inverse reach the submitted raster uniform, compute=${compute}`, async () => {
    const { view, renderer, work } = setup({ recording: { compute }, modules: [sceneHost(), meterHost] })
    try {
      const main = await view({
        document: clearDocument,
        world: otherWorld(),
        camera: { ...camera, position: [0, 1, 8] },
        jitter: false,
        size: [128, 128],
      })
      run(main)
      const [draw] = work('test.geometry')
      assert.equal(draw.kind, 'raster')
      const block = draw.batches[0].bindings.find((binding) => binding.name === 'view')
      assert.ok(block?.kind === 'uniform')
      const values = uniformValues(viewLayout, Uint8Array.from(block.bytes))
      assert.equal(values.projection[0], 0.25)
      assert.equal(values.projection[15], 1)
      assert.ok(Math.abs(values.projection[10] - 1 / 49.5) < 1e-7)
      assert.equal(values.inverseViewProjection[10], 49.5)
    } finally {
      renderer.dispose()
    }
  })
}
