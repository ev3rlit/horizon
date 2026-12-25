import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gzipSync, gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import {
  changedParts,
  compile,
  decodeElevation,
  evaluate,
  geometryKeys,
  heightAt,
  parseWorld,
  quality,
  readElevation,
  scatter,
  serializeWorld,
  surveyCamera,
} from '../../../packages/engine/src/index'
import { materialKey, sceneKey } from '../../../src/three/scene-key'

const packed = readFileSync('examples/studio/worlds/relief/krossa.r16.gz')
const fixture = () => parseWorld(readFileSync('examples/studio/worlds/03-krossa.json', 'utf8'))
test('A flooded or corrupt elevation archive is rejected before world generation', async () => {
  const encode = (n: number) => new Uint8Array(gzipSync(Buffer.alloc(n)))
  await assert.rejects(decodeElevation('sample', new Uint8Array([4, 1])))
  await assert.rejects(decodeElevation('sample', encode(0)), /정사각형/)
  await assert.rejects(decodeElevation('sample', encode(10)), /정사각형/)
  await assert.rejects(decodeElevation('sample', encode(2049 * 2049 * 2 + 1)), /2049/)
  const bytes = new Uint8Array(gzipSync(Buffer.from([0, 0, 1, 0, 0, 32, 255, 255])))
  const grid = await decodeElevation('test', bytes)
  assert.deepEqual([...grid.heights], [-1024, -1023.875, 0, 7167.875])
  assert.equal(readElevation(grid, -16000, 16000), 0)
  assert.equal(readElevation(grid, 18000, -20000), -1023.875)
})
test('The interpolant reproduces grid nodes and cannot overshoot the four corner heights', () => {
  const grid = {
    id: 'fixture',
    side: 5,
    heights: new Float32Array([
      1, 1, 1, 50, 10, 1, 90, 90, 90, 10, -1, -1, -1, -1, 300, -1, 2, 3, 4, 0, 0, 0, 0, 0, 0,
    ]),
  }
  for (let z = 0; z < 5; z++)
    for (let x = 0; x < 5; x++) {
      const q = (u: number, v: number) =>
        readElevation(grid, (x + u) * 8000 - 16000, (z + v) * 8000 - 16000)
      const k = z * 5 + x,
        h = grid.heights
      assert.equal(q(0, 0), h[k])
      if (z === 4 || x === 4) continue
      const neighbors = [h[k], h[k + 1], h[k + 5], h[k + 6]]
      for (let v = 0; v <= 16; v++)
        for (let u = 0; u <= 16; u++) {
          const y = q(u / 16, v / 16)
          assert.ok(y >= Math.min(...neighbors) && y <= Math.max(...neighbors))
        }
    }
})
test('Only validated resource IDs are accepted and elevation data is explicit', () => {
  const world = fixture()
  assert.deepEqual(parseWorld(serializeWorld(world)), world)
  assert.throws(() => heightAt(world, 0, 0), /표고/)
  assert.throws(
    () => heightAt(world, 0, 0, 1, { id: 'unrelated', side: 2, heights: new Float32Array(4) }),
    /표고/,
  )
  for (const bad of ['../file', 'https://example.test', 'C:\\data', '', 'a'.repeat(49)]) {
    world.terrain.elevation!.id = bad
    assert.throws(() => parseWorld(JSON.stringify(world)), /terrain.elevation.id/)
  }
  delete world.terrain.elevation
  assert.throws(() => parseWorld(JSON.stringify(world)), /표고/)
  world.terrain.profile = 'mesa'
  assert.throws(() => parseWorld(JSON.stringify(world)), /툰드라/)
})
test('Wetness and cover change the frame only. Channel edits invalidate the grid and scatter.', () => {
  const initial = fixture(),
    edited = fixture()
  const keys = geometryKeys(initial)
  edited.terrain.wetness = 0.11
  edited.terrain.cover = 0.12
  const frame = evaluate(edited, 4)
  assert.equal(frame.cover, 0.12)
  assert.equal(frame.wetness, 0.11)
  assert.equal(sceneKey(edited), sceneKey(initial))
  assert.equal(materialKey(edited), materialKey(initial))
  assert.deepEqual(geometryKeys(edited), keys)
  edited.terrain.elevation!.channelOffset++
  assert.notEqual(sceneKey(edited), sceneKey(initial))
  assert.equal(materialKey(edited), materialKey(initial))
  assert.deepEqual(changedParts(geometryKeys(edited), keys), {
    noise: false,
    plants: true,
    terrain: true,
    rocks: true,
    sections: false,
  })
  assert.deepEqual(geometryKeys(quality(initial, 'draft')), keys)
})
test('The packaged survey is intact and the camera clears water, topography and rock bounds', async () => {
  const world = fixture()
  const grid = await decodeElevation(world.terrain.elevation!.id, packed)
  assert.equal(grid.side, 1025)
  assert.equal(
    createHash('sha256').update(gunzipSync(packed)).digest('hex'),
    'f0d64e2d856977909e487534a9596d2fcee64a984664d714de6d5fe55d744d78',
  )
  const { terrain, rocks } = compile(world, world.render.terrainCells, grid)
  assert.ok(terrain.branches)
  assert.ok(Math.abs(terrain.indices.length / (6 * world.render.terrainCells ** 2) - 1) < 0.05)
  assert.ok(terrain.positions.every(Number.isFinite))
  assert.ok(rocks.length > 100)
  assert.deepEqual(rocks, scatter(world, terrain))
  const check = surveyCamera(world, terrain)
  assert.equal(check.noDirection, null)
  assert.equal(check.outside, null)
  assert.equal(check.submerged, null)
  assert.ok(check.minimum!.meters > 1)
  for (let i = 0; i < check.frames; i++) {
    const [x, y, z] = evaluate(world, i / 24).pose.eye
    for (const {
      center: [a, b, c],
      scale,
    } of rocks) {
      const bound = 0.74 * Math.max(...scale) + 0.81
      if ((x - a) ** 2 + (y - b) ** 2 + (z - c) ** 2 < bound * bound)
        assert.fail('boulder clearance at ' + i)
    }
  }
})
