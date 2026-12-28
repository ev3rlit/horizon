import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { nearShoots, shootTopology, tipVertices, leavesPerShoot } from './shoots'
import { vantage } from './camera'
import { recordCount, shoots, structureSize } from './canopy'

test('every folded leaf joins both sides to one spine and has a distinct tip', () => {
  assert.equal(shootTopology.length % 3, 0)
  assert.equal(new Set(shootTopology).size, tipVertices)
  assert.equal(Math.max(...shootTopology), tipVertices - 1)
  for (let i = 0; i < shootTopology.length; i += 3)
    assert.equal(new Set(shootTopology.slice(i, i + 3)).size, 3)
  for (let i = 0; i < leavesPerShoot; i++) {
    const offset = tipVertices - 15 * (i + 1)
    // Four intervals on each side of the midrib.
    for (let j = 1; j < 4; j++) {
      const spine = offset + 3 * j + 1
      assert.equal(shootTopology.filter((n) => n === spine).length, 6)
    }
  }
})

test('bud selection follows the true 3D shoot position, independent of the wind and view direction', () => {
  const sk = new Float32Array(readFileSync(new URL('./skeleton.bin', import.meta.url)).buffer)
  assert.equal(sk.length, 8 * structureSize)
  const trees = new Float32Array([107, 60, 11, 2.13, 190, 70, 7, 3.41])
  const land = { trees, height: () => 0, shadeAtEye: () => 0, data: new Uint16Array() }
  const p = { ...vantage(3), height: 3.5 }
  const list = nearShoots(land, sk, trees, p)
  assert.deepEqual(list, nearShoots(land, sk, trees, { ...p, yaw: p.yaw + Math.PI }))
  assert.ok(list.length > 0 && list.length < shoots * 8)
  const ids = new Set()
  for (let i = 0; i < list.length; i += 8) {
    const k = list[i + 4]
    assert.ok(k >= 0 && k < shoots)
    assert.equal(list[i], 107)
    assert.ok(!ids.has(k))
    ids.add(k)
    assert.ok(sk[(recordCount * 2 + 384 + k) * 8 + 5] > 0)
  }
  assert.equal(nearShoots(land, sk, trees, { ...p, height: 80 }).length, 0)
})
