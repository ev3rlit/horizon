import assert from 'node:assert/strict'
import test from 'node:test'
import { PNG } from 'pngjs'
import { pinhole } from '../packages/reference/src/camera'
import { decodePfm, encodePfm, Film, preview } from '../packages/reference/src/film'
import { empty, walkway } from '../packages/reference/src/fixtures'
import { black, dot, length, sub, unit } from '../packages/reference/src/math'
import { sampleKey, uniform } from '../packages/reference/src/sampler'
import { defineScene } from '../packages/reference/src/scene'

test('Scene owns immutable input and reports the offending field or face', () => {
  const data = walkway().data
  const env: [number, number, number] = [1, 1, 1]
  const scene = defineScene({ ...data, environment: env })
  env[0] = 9
  assert.equal(scene.data.environment[0], 1)
  assert.ok(Object.isFrozen(scene.data.vertices[0]) && Object.isFrozen(scene.faces[0].normal))
  assert.ok(Object.isFrozen(scene.lights[0].corner))
  assert.throws(
    () => defineScene({ ...data, triangles: [{ indices: [0, 1, 0], material: 0 }] }),
    /triangles\[0\].*degenerate/,
  )
  assert.throws(
    () => defineScene({ ...data, triangles: [{ indices: [0, 1, 999], material: 0 }] }),
    /triangles\[0\].indices\[2\]/,
  )
  assert.throws(
    () => defineScene({ ...data, triangles: [{ indices: [0, 1, 2], material: 99 }] }),
    /triangles\[0\].material/,
  )
  assert.throws(
    () => defineScene({ ...data, lights: [{ ...data.lights[0], radiance: [1, 1, -1] }] }),
    /radiance/,
  )
  assert.throws(
    () => defineScene({ ...data, lights: [{ ...data.lights[0], v: [0, 1, 1] }] }),
    /orthogonal/,
  )
  assert.throws(() => defineScene({ ...data, materials: [[1.01, 0, 0]] }), /materials/)
  assert.throws(() => defineScene({ ...data, environment: [0, 0, Infinity] }), /environment/)
  assert.throws(
    () => defineScene({ ...data, camera: { ...data.camera, target: data.camera.eye } }),
    /camera.target/,
  )
  assert.throws(() => defineScene({ ...data, camera: { ...data.camera, fovY: 180 } }), /fovY/)
})

test('Vertical FOV, raster Y, aspect ratio, centre and four corners agree', () => {
  const camera = walkway().data.camera
  const centre = pinhole(camera, 9, 5)(4, 2)
  assert.ok(Math.abs(dot(centre.direction, unit(sub(camera.target, camera.eye))) - 1) < 1e-14)
  const ray = pinhole({ ...empty().data.camera, fovY: 90 }, 8, 4)
  for (const x of [0, 8])
    for (const y of [0, 4]) {
      assert.ok(length(sub(ray(x, y, 0, 0).direction, unit([x ? 2 : -2, y ? -1 : 1, -1]))) < 1e-14)
    }
})

test('Uniform coordinates are deterministic and independently addressed', () => {
  const sample = (...a: [number, number, number, number]) => uniform(sampleKey(a[0], a[1], a[2]), a[3])
  const values = [
    sample(1, 2, 3, 4),
    sample(2, 2, 3, 4),
    sample(1, 3, 3, 4),
    sample(1, 2, 4, 4),
    sample(1, 2, 3, 5),
  ]
  assert.equal(sample(1, 2, 3, 4), values[0])
  assert.equal(new Set(values).size, 5)
  assert.ok(values.every((x) => x > 0 && x < 1))
})

test('Double accumulation, high dynamic range, PFM row order and display-only exposure', () => {
  const film = new Film(2, 2)
  for (let p = 0; p < 4; p++)
    for (const v of [0, 2]) {
      film.add(p, { direct: [p + v, 0.25, 0.5], indirect: black, emission: black })
    }
  const image = film.image()
  const data = encodePfm(image)
  const header = Buffer.from('PF\n2 2\n-1.0\n')
  assert.ok(data.subarray(0, header.length).equals(header))
  assert.equal(data.readFloatLE(header.length), 3)
  assert.equal(data.readFloatLE(header.length + 4), 0.25)
  assert.equal(data.readFloatLE(header.length + 8), 0.5)
  assert.deepEqual(decodePfm(data), image)
  const rgba = PNG.sync.read(preview(image)).data
  assert.deepEqual([...rgba.slice(0, 4)], [255, 137, 188, 255])
  assert.equal(PNG.sync.read(preview(image, -2)).data[0], 137)
  assert.deepEqual(encodePfm(image), data)
  assert.throws(() => decodePfm(data.subarray(0, -1)), /length/)
  assert.throws(
    () => film.add(0, { direct: [0, NaN, 0], indirect: black, emission: black }),
    /Non-finite/,
  )
})
