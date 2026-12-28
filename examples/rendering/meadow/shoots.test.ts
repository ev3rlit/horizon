import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import {
  selectShoots,
  nearShoots,
  shootTopology,
  tipVertices,
  leavesPerShoot,
  twigFan,
  twigVertices,
} from './shoots'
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

test('the colour prefix skips hidden shoots without dropping any light-space branch', () => {
  const sk = new Float32Array(readFileSync(new URL('./skeleton.bin', import.meta.url)).buffer)
  const trees = new Float32Array([0, 3, 6, 0.13, 0, -3, 6, 1.41, 3, 0, 6, 3.67])
  const land = { trees, height: () => 0, shadeAtEye: () => 0, data: new Uint16Array() }
  const pose = { ...vantage(1), height: 2.8 }
  const full = nearShoots(land, sk, trees, pose)
  const keys = (data: Float32Array) =>
    Array.from({ length: data.length / 8 }, (_, i) => data.slice(i * 8, i * 8 + 5).join(',')).sort()
  const source = keys(full)
  for (const yaw of [0, 2, 4, Math.PI]) {
    const { all, visible } = selectShoots(land, sk, trees, { ...pose, yaw })
    assert.deepEqual(keys(all), source)
    assert.ok(visible > 0 && visible < (all.length / 8) * 0.85)
    // Every hidden centre must also lie outside the unclipped frustum.
    for (let i = visible * 8; i < all.length; i += 8) {
      const [x, z, h, type, k] = all.subarray(i, i + 5)
      const at = (Math.floor(type) * recordCount + 384 + k) * 8
      const seed = type % 1,
        angle = seed * 6.283,
        scale = h * (0.84 + 0.38 * ((seed * 31) % 1))
      const a = x + scale * (sk[at + 4] * Math.cos(angle) - sk[at + 6] * Math.sin(angle))
      const b = z + scale * (sk[at + 4] * Math.sin(angle) + sk[at + 6] * Math.cos(angle))
      const dy = h * (sk[at + 5] - 0.02) - pose.height
      const right = a * Math.cos(yaw) - b * Math.sin(yaw)
      const along = a * Math.sin(yaw) + b * Math.cos(yaw)
      const d = along * Math.cos(pose.pitch) + dy * Math.sin(pose.pitch)
      const up = dy * Math.cos(pose.pitch) - along * Math.sin(pose.pitch)
      assert.ok(
        d <= 0 || Math.abs(right) > (d * Math.tan(0.445) * 16) / 9 || Math.abs(up) > d * Math.tan(0.445),
      )
    }
  }
})

test('bent twigs have a heel, elbow and tip with no open seams or reversed caps', () => {
  const remaining = new Set<string>()
  const vertices = (1 + twigFan) * twigVertices
  const used = new Set<number>()
  let count = 0
  for (let i = 0; i < shootTopology.length && shootTopology[i] < vertices; i += 3) {
    const stem = Math.floor(shootTopology[i] / twigVertices)
    for (let j = 0; j < 3; j++) {
      const a = shootTopology[i + j],
        b = shootTopology[i + ((j + 1) % 3)]
      used.add(a)
      assert.equal(Math.floor(b / twigVertices), stem)
      assert.ok(!remaining.has(a + ',' + b))
      if (!remaining.delete(b + ',' + a)) remaining.add(a + ',' + b)
    }
    count++
  }
  assert.equal(remaining.size, 0)
  assert.equal(used.size, vertices)
  assert.equal(count, 2 * vertices - 4 * (twigFan + 1))
})
