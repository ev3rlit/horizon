import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Vector3 } from 'three/webgpu'
import { parseWorld, terrainMesh, decodeElevation } from '../src/engine/index'
import { terrainBatches } from '../src/three/terrain-batches'

test('RTIN batches partition indices exactly once and share normals, indices and positions across draw bounds', async () => {
  const world = parseWorld(readFileSync('worlds/04-stokksnes.json', 'utf8'))
  const data = terrainMesh(
    world,
    96,
    await decodeElevation('stokksnes', readFileSync('worlds/relief/stokksnes.r16.gz')),
  )
  const whole = terrainBatches(data, 0)
  assert.equal(whole.length, 1)
  assert.equal(terrainBatches({ ...data, branches: undefined }, 32).length, 1)
  for (const limit of [258, 512, 4096]) {
    const parts = terrainBatches(data, limit)
    assert.ok(parts.length > 1 && parts.length < 200)
    assert.deepEqual(whole[0].getAttribute('normal').array, parts[0].getAttribute('normal').array)
    let next = 0
    for (const p of parts) {
      assert.equal(p.index, parts[0].index)
      assert.equal(p.index!.array, data.indices)
      assert.equal(p.getAttribute('position'), parts[0].getAttribute('position'))
      assert.equal(p.getAttribute('position').array, data.positions)
      assert.equal(p.getAttribute('normal'), parts[0].getAttribute('normal'))
      const { start, count } = p.drawRange
      assert.equal(start, next)
      assert.equal(count % 3, 0)
      assert.ok(count / 3 <= limit && count > 0)
      const pt = new Vector3()
      while (next < start + count) {
        pt.fromArray(data.positions, data.indices[next++] * 3)
        assert.ok(p.boundingBox!.containsPoint(pt))
        assert.ok(p.boundingSphere!.distanceToPoint(pt) < 1e-6)
      }
    }
    assert.equal(next, data.indices.length)
    parts.forEach((p) => p.dispose())
  }
  whole[0].dispose()
})
