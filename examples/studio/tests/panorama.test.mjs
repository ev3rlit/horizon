import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { PerspectiveCamera, Vector3 } from 'three'
import { FlyCamera } from '../../../packages/engine/src/time.ts'
import { parseWorld } from '../../../packages/engine/src/world.ts'
import { axes, facePose, unwrap, view, bearing } from '../scripts/panorama/sphere.mjs'
import { annotate } from '../scripts/panorama/gpano.mjs'
import { newView } from '../scripts/panorama/bookmark.mjs'
const buffer = (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) })

// A colour cube encoding true 3D world directions. Three derives the
// axes independently of the stitcher's six explicit sign permutations.
function projected({ eye, target, fov }, width, height) {
  const cam = new PerspectiveCamera(fov, width / height, 0.1, 1000)
  cam.position.set(...eye)
  cam.lookAt(...target)
  cam.updateMatrixWorld()
  const result = buffer(width, height)
  const direction = new Vector3()
  let k = 0
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      direction
        .set((2 * (x + 0.5)) / width - 1, 1 - (2 * (y + 0.5)) / height, 0.5)
        .unproject(cam)
        .sub(cam.position)
        .normalize()
      for (const v of direction) result.data[k++] = 127.5 + 127.5 * v
      result.data[k++] = 255
    }
  return result
}

test('Six overlapping faces reconstruct the 3D rays at the poles, equator, corners and longitude seam', () => {
  const eye = [730, 12, -10000]
  const cube = axes.map((_, i) => projected(facePose(eye, i), 96, 96))
  const sphere = buffer(384, 192)
  const profile = unwrap(cube, sphere)
  assert.ok(profile.pairs > 2000 && profile.mae < 0.5 && profile.p95 <= 1)
  assert.throws(() => unwrap(cube.slice(1), sphere))
  assert.throws(() => unwrap(cube, buffer(384, 384)))
  for (const [x, y, z] of [
    [0, 0, -1],
    [1, 0, 0],
    [-1, 0, 0],
    [0, 0, 1],
    [0.01, 1, 0],
    [0, -1, 0.01],
    [1, 1, 1],
    [1, -1, -1],
    [-0.01, 0, 1],
  ]) {
    const target = [eye[0] + x, eye[1] + y, eye[2] + z]
    const expected = projected({ eye, target, fov: 51 }, 120, 50)
    const raster = buffer(120, 50)
    view(sphere, raster, Math.atan2(x, -z) + 10 * Math.PI, Math.atan2(y, Math.hypot(x, z)), 51)
    assert.ok(
      raster.data.every((v, i) => Math.abs(v - expected.data[i]) <= 2),
      [x, y, z].join(','),
    )
  }
})

test('A panorama export adds exactly one unique camera bookmark preserving time, reference and location', () => {
  const source = parseWorld(readFileSync('examples/studio/worlds/04-stokksnes.json', 'utf8'))
  const mark = source.bookmarks[1]
  source.bookmarks[0].id = 'pano-1'
  const angles = { yaw: -1.4, pitch: 0.56, fov: 38 }
  const { text, id } = newView(source, mark, angles)
  const w = parseWorld(text)
  assert.equal(id, 'pano-2')
  const added = w.bookmarks.pop()
  assert.deepEqual(w, source)
  assert.equal(added.reference, mark.reference)
  assert.deepEqual(added.eye, mark.eye)
  assert.equal(added.frame, mark.frame)
  const camera = new FlyCamera(added)
  assert.equal(camera.fov, angles.fov)
  assert.ok(Math.abs(camera.yaw - angles.yaw) < 1e-10)
  assert.ok(Math.abs(camera.pitch - angles.pitch) < 1e-10)
  assert.equal(bearing(-Math.PI / 2), 270)
  assert.throws(() => newView({ ...source, bookmarks: Array(64).fill(mark) }, mark, angles), /64/)
  const border = { ...mark, eye: [49999.5, 34, 2000], target: [49500, 34, 2000] }
  const turn = { yaw: Math.PI / 2, pitch: 0, fov: 55 }
  assert.equal(parseWorld(newView(source, border, turn).text).bookmarks.at(-1).target[0], 50000)
  border.eye[0] = 50000
  assert.throws(() => newView(source, border, turn), /경계/)
})

test('GPano metadata preserves JFIF, camera heading and original scan bytes', () => {
  const jpeg = Buffer.from([255, 216, 255, 224, 0, 7, 74, 70, 73, 70, 0, 255, 218, 113, 255, 217])
  const tagged = annotate(jpeg, 2048, { yaw: -Math.PI / 2, pitch: Math.PI / 6, fov: 52 })
  assert.deepEqual(tagged.subarray(0, 11), jpeg.subarray(0, 11))
  assert.equal(tagged.readUInt16BE(11), 0xffe1)
  assert.deepEqual(tagged.subarray(13 + tagged.readUInt16BE(13)), jpeg.subarray(11))
  assert.match(tagged.toString(), /GPano:FullPanoWidthPixels="8192"/)
  assert.match(tagged.toString(), /GPano:InitialViewHeadingDegrees="270.00000"/)
  assert.match(tagged.toString(), /GPano:InitialViewPitchDegrees="30.00000"/)
})
