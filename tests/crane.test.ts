import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  cameraAt,
  extendCamera,
  geometryKeys,
  parseWorld,
  serializeWorld,
  type Pose,
} from '../src/engine/index'
const read = (id = '06-skye') => parseWorld(readFileSync('worlds/' + id + '.json', 'utf8'))
const same = (a: Pose, b: Pose) => {
  assert.ok(Math.abs(a.fov - b.fov) < 1e-10)
  for (const key of ['eye', 'target'] as const)
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(a[key][i] - b[key][i]) < 1e-10)
}
test('A move to a saved pose keeps the complete preceding track, geometry and original clock', () => {
  for (const id of ['06-skye', '07-wadi-rum']) {
    const world = read(id)
    const bytes = serializeWorld(world)
    const to = world.bookmarks!.find((m) => m.id === 'aerie')!
    const extended = parseWorld(
      serializeWorld(extendCamera(world, to, { seconds: 26, lift: 17, side: -34 })),
    )
    assert.equal(serializeWorld(world), bytes)
    assert.deepEqual({ ...extended, camera: world.camera }, world)
    assert.deepEqual(geometryKeys(world), geometryKeys(extended))
    assert.equal(extended.camera.length, 61)
    for (let frame = 0; frame <= 816; frame++)
      same(cameraAt(extended.camera, frame / 24), cameraAt(world.camera, frame / 24))
    assert.equal(extended.camera.at(-1)?.at, 60)
    same(cameraAt(extended.camera, 60), to)
  }
})
test('The extra key preserves a non-uniform incoming slope and pans across the short yaw arc', () => {
  const w = read()
  w.bookmarks = []
  const dir = (x: number, degrees: number): Pose => ({
    eye: [x, 2, 0],
    target: [x + 10 * Math.sin((degrees * Math.PI) / 180), 2, -10 * Math.cos((degrees * Math.PI) / 180)],
    fov: 45,
  })
  w.camera = [
    { at: 0, ...dir(-1, 175) },
    { at: 0.2, ...dir(0.1, 176) },
    { at: 4, ...dir(1, 179) },
  ]
  const to = dir(19, -178)
  const c = extendCamera(w, to, { seconds: 3.5, lift: 12 })
  for (let i = 0; i <= 480; i++) same(cameraAt(w.camera, i / 120), cameraAt(c.camera, i / 120))
  for (let i = 480; i <= 900; i++) {
    const p = cameraAt(c.camera, i / 120)
    assert.ok(p.target[2] - p.eye[2] > 9)
  }
  assert.ok(cameraAt(c.camera, 6.25).eye[1] > 11)
  same(cameraAt(c.camera, 7.5), to)
})
test('Camera extension rejects impossible durations, an undefined bearing and too few keys', () => {
  const w = read(),
    to = w.bookmarks![0]
  for (const seconds of [Infinity, NaN, 0, -1, 3600])
    assert.throws(() => extendCamera(w, to, { seconds }))
  assert.throws(() => extendCamera(w, { eye: [0, 0, 0], target: [0, 4, 0], fov: 50 }, { seconds: 20 }))
  const full = extendCamera(w, to, { seconds: 60 })
  assert.equal(full.camera.length, 64)
  assert.throws(() => extendCamera(full, to, { seconds: 5 }))
})
