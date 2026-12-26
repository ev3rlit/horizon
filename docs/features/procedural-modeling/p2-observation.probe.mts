// Read existing P1 evidence and synthetic float buffers only. No browser or GPU.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { PNG } from 'pngjs'
import { cameraValues, projectPoint } from '../../../packages/rendering/src/host'
import { difference } from '../../../packages/rendering/tools/images'
import { cameraFor, size } from '../../../examples/procedural-modeling/verify-scene.ts'

test('P2-B/C: a screen coordinate cannot identify the two sides of a seam or a hidden point', (t) => {
  const camera = cameraFor('uv', 'still')
  const { values } = cameraValues(camera, {
    render: size,
    output: size,
    frame: 0,
    time: 0,
    delta: 1 / 60,
    jitter: false,
    previous: null,
  })
  // P1 port +X,+Z top corner and a second point on the same view ray.
  const p = [-1.4, 2.5, 2.6] as const
  const behind = (i: number) => 2 * p[i] - camera.position[i]
  const a = projectPoint(values, p)
  const b = projectPoint(values, [behind(0), behind(1), behind(2)])
  assert.ok(a.w > 0 && a.uv.every((v) => v > 0 && v < 1))
  assert.ok(a.uv.every((u, i) => Math.abs(u - b.uv[i]) < 1e-7))
  assert.ok(a.depth > b.depth)
  t.diagnostic(
    JSON.stringify({ pixel: a.uv.map((u, i) => Math.floor(u * size[i])), depth: [a.depth, b.depth] }),
  )
})

test('P2-B/D: the RGB default misses a field value stored in the fourth component', (t) => {
  // material-fields.scene.ts uses xyz for the gradient and w for the value.
  const probe = (wear: number) => ({
    width: 1,
    height: 1,
    channels: 4,
    data: Float32Array.of(0, 0.25, 0, wear),
  })
  const a = probe(0.625),
    b = probe(0.75)
  const rgb = difference(a, b)
  assert.equal(rgb.max, 0)
  const scalar = (p: ReturnType<typeof probe>) => ({ ...p, channels: 1, data: p.data.slice(3) })
  const linear = difference(scalar(a), scalar(b), { unit: 1, channels: 1 })
  assert.deepEqual(linear, { count: 1, mean: 0.125, p99: 0.125, max: 0.125 })
  t.diagnostic(JSON.stringify({ rgb, linear }))
})

test('P2-C/D: P1 archived RGB8 comparison has p99 zero even with a changed sample', (t) => {
  function shot(api: string) {
    const path = new URL('./verification/p1/' + api + '/uv-still.png', import.meta.url)
    const { data, width, height } = PNG.sync.read(readFileSync(path))
    assert.deepEqual([width, height], size)
    return { width, height, data: Uint32Array.from(data), channels: 4 }
  }
  const a = shot('webgl2'),
    b = shot('webgpu')
  const rgb = difference(a, b, { unit: 1, channels: 3 })
  assert.equal(rgb.count, 1280 * 720 * 3)
  assert.equal(rgb.p99, 0)
  assert.equal(rgb.max, 1)
  assert.equal(rgb.mean, 1 / rgb.count)
  const green = 4 * (273 * a.width + 755) + 1
  assert.deepEqual([a.data[green], b.data[green]], [226, 227])
  t.diagnostic(JSON.stringify(rgb))
})
