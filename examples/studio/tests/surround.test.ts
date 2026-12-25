import { gunzipSync } from 'node:zlib'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import {
  parseWorld,
  decodeElevation,
  withSurround,
  surfaceAt,
  terrainMesh,
  type TerrainSurface,
  compile,
  geometryKeys,
  changedParts,
} from '../../../packages/engine/src/index'
import { sceneKey } from '../../../src/three/scene-key'
import { waterGrid } from '../../../src/three/water-grid'

const data = [
  ['03-krossa', 'fd4ff36efab4dabacc2284448cb5904ba10f12f6b6cac5eab69767c6c204ef0a'],
  ['04-stokksnes', '387cce4200372f97054c767713cc39a69244b6a49331b3acf5147e4056c43436'],
  ['07-jungfrau', 'a8e9dbda8b5bca74d25999e1db0bf8b4b053295ac03731147aea7dc098d00434'],
  ['08-romsdalen', '7e0b6334d8076f603d02cbb3705fb15a4db9ab688839919badcb06e431bed873'],
  ['09-matterhorn', 'c8d7b5b0b0c5482d57826e9b6f843de834284731ea27287f8092aaa50795602c'],
  ['05-landmannalaugar', '9fcc400e00b25494d83b540a72a23c9964e86d3b5069d7df3313e33bb3965271'],
]
function connected({ positions, indices }: TerrainSurface) {
  const nodes = positions.length / 3
  const edges = new Map<number, number>()
  let area = 0
  function edge(a: number, b: number) {
    const key = Math.min(a, b) * nodes + Math.max(a, b)
    const old = edges.get(key)
    const direction = a < b ? 1 : -1
    if (old !== undefined) assert.equal(old, -direction, 'edge incidence or winding')
    edges.set(key, (old ?? 0) + direction)
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i],
      b = indices[i + 1],
      c = indices[i + 2]
    const x = positions[3 * a],
      z = positions[3 * a + 2]
    const twice =
      (positions[3 * b + 2] - z) * (positions[3 * c] - x) -
      (positions[3 * b] - x) * (positions[3 * c + 2] - z)
    assert.ok(twice > 0, 'inverted or degenerate face ' + i / 3)
    area += twice / 2
    edge(a, b)
    edge(b, c)
    edge(c, a)
  }
  assert.equal(nodes - edges.size + indices.length / 3, 1)
  assert.ok(Math.abs(area - 80000 ** 2) < 0.1, String(area))
  let length = 0
  for (const [key, balance] of edges) {
    if (!balance) continue
    const a = Math.floor(key / nodes) * 3,
      b = (key % nodes) * 3
    const x = positions[a],
      z = positions[a + 2]
    assert.ok(
      (x === positions[b] && Math.abs(x) === 40000) || (z === positions[b + 2] && Math.abs(z) === 40000),
      'edge open inside the survey',
    )
    length += Math.hypot(x - positions[b], z - positions[b + 2])
  }
  assert.equal(length, 320000)
}

for (const [name, expected] of data)
  test('Closed 80 km survey without changing central contacts · ' + name, async () => {
    const world = parseWorld(readFileSync('examples/studio/worlds/' + name + '.json', 'utf8'))
    const id = world.terrain.elevation!.id
    const center = await decodeElevation(
      id,
      readFileSync('examples/studio/worlds/relief/' + id + '.r16.gz'),
    )
    const bytes = readFileSync('examples/studio/worlds/relief/surround/' + id + '.r16.gz')
    assert.equal(createHash('sha256').update(gunzipSync(bytes)).digest('hex'), expected)
    const wide = await decodeElevation(id + '-surround', bytes)
    assert.equal(wide.side, 641)
    // Compare both sides even when the shipped world already enables the outer grid.
    delete world.terrain.elevation!.surround
    world.render.terrainCells = 96
    // Grid storage and compressed bintrees use different height queries.
    if (name === '04-stokksnes') world.terrain.elevation!.sampling = 'grid'
    const reference = terrainMesh(world, 96, center)
    const next = structuredClone(world)
    next.terrain.elevation!.surround = true
    const request = parseWorld(JSON.stringify(next))
    const changes = changedParts(geometryKeys(request), geometryKeys(world))
    assert.equal(changes.terrain, true)
    assert.equal(changes.noise, false)
    assert.notEqual(sceneKey(request), sceneKey(world))
    assert.throws(() => withSurround(next, reference, undefined), /원경/)
    assert.throws(() => withSurround(next, reference, center), /원경/)
    const { terrain } = compile(request, 96, center, wide)
    const draw = terrain.surround!
    assert.ok(draw)
    for (const field of ['positions', 'indices', 'shelter'] as const) {
      assert.deepEqual(terrain[field], reference[field])
      if (terrain[field]) assert.equal(terrain[field].buffer, draw[field]!.buffer)
    }
    assert.deepEqual(terrain.branches, reference.branches)
    assert.equal(draw.positions.length / 3 - reference.positions.length / 3, 38512)
    assert.ok(draw.positions.every(Number.isFinite))
    if (draw.shelter) {
      assert.ok(draw.shelter.every((v) => Number.isFinite(v) && Math.abs(v) <= 1))
      assert.equal(draw.shelter.length * 3, draw.positions.length)
    }
    for (const x of [-16000, -15999.9, 80, 15999, 16000])
      for (const z of [-16000, -91, 16000]) {
        assert.equal(surfaceAt(terrain, x, z), surfaceAt(reference, x, z))
      }
    assert.throws(() => surfaceAt(terrain, 16000.1, 0), /범위/)
    connected(draw)
    // Worker transfer must neither clone the prefix nor detach a second time.
    const buffers = [terrain.positions.buffer, terrain.indices.buffer]
    if (terrain.shelter) buffers.push(terrain.shelter.buffer)
    if (terrain.branches) buffers.push(terrain.branches.buffer)
    const received = structuredClone(terrain, { transfer: buffers as ArrayBuffer[] })
    assert.equal(received.positions.buffer, received.surround!.positions.buffer)
    assert.equal(received.indices.buffer, received.surround!.indices.buffer)
    if (name === '04-stokksnes') {
      const sheet = waterGrid(received, 0)
      sheet.computeBoundingBox()
      assert.equal(sheet.boundingBox!.min.y, -40000)
      assert.ok(sheet.index!.count > 0)
      sheet.dispose()
    }
  })
