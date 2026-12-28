import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { receiverVolume } from './receivers'
import { vantage } from './camera'
import { meadow, sequence } from './planting'
import { survey } from './land'
import { treeIndex } from './canopy'
import { selectShoots } from './shoots'
import { boughIndex } from './boughs'
import { sun } from './sun'

test('no sphere touching a ray to a visible sample is lost, including the outer bilinear taps', () => {
  const r = sequence(1477)
  const ty = Math.tan(meadow.fov / 2),
    tx = (ty * 16) / 9
  const [a, , b] = sun.horizontal,
    [c, d, e] = sun.vertical
  // Solve the two projection equations for a direction with dx = -1.
  const dz = a / b,
    dy = (c - e * dz) / d
  for (let j = 0; j < 224; j++) {
    const p = { ...vantage(1), yaw: r() * Math.PI * 2, pitch: r() * 3.02 - 1.54 }
    const keep = receiverVolume(p)
    const ca = Math.cos(p.yaw),
      sa = Math.sin(p.yaw),
      cp = Math.cos(p.pitch),
      sp = Math.sin(p.pitch)
    for (let i = 0; i < 256; i++) {
      const depth = 0.028 + r() ** 3 * 90,
        side = depth * tx * (i % 2 ? 2 * r() - 1 : i & 2 ? 1 : -1),
        up = depth * ty * (i % 3 ? 2 * r() - 1 : i & 4 ? 1 : -1)
      const distance = cp * depth - sp * up
      const t = i % 17 ? r() * 98 : 0
      const shiftH = ((r() - 0.5) * sun.width) / 512,
        shiftV = ((r() - 0.5) * sun.height) / 512
      const x = ca * side + sa * distance - t + shiftH * a + shiftV * c
      const z = ca * distance - sa * side + t * dz + shiftH * b + shiftV * e
      const y = sp * depth + cp * up + t * dy + shiftV * d
      const radius = 12 * r()
      const u = r() - 0.5,
        v = r() - 0.5,
        w = r() - 0.5
      const s = radius / Math.hypot(u, v, w)
      assert.ok(keep(x + s * u, y + s * v, z + s * w, radius))
    }
  }
})

test('a tree behind the viewer is rejected only when the light cannot carry its shadow forward', () => {
  const left = { ...vantage(1), yaw: -Math.PI / 2, pitch: 0 }
  const right = { ...left, yaw: Math.PI / 2 }
  assert.equal(receiverVolume(left)(5, 0, 0, 0.2), false)
  assert.equal(receiverVolume(right)(-5, 4, 3, 0.2), true)
  assert.equal(receiverVolume(left)(0.02, 0, 0, 0.02), true)
})

test('the forest trail removes unreachable shadows but preserves every visible twig and leaf instance', () => {
  const land = survey(meadow.seed)
  const wood = new Float32Array(readFileSync(new URL('./skeleton.bin', import.meta.url)).buffer)
  const trees = treeIndex(land, wood),
    boughs = boughIndex(wood)
  const p = vantage(3)
  for (const yaw of [p.yaw, p.yaw + Math.PI, 0, 0.31, -0.57]) {
    const pose = { ...p, yaw },
      receives = receiverVolume(pose)
    const all = trees(pose),
      pruned = trees(pose, receives)
    assert.deepEqual(pruned.color, all.color)
    assert.deepEqual(pruned.cast, all.cast)
    assert.ok(pruned.projected.length <= all.cast.length)
    const select = [
      (clip: boolean) => selectShoots(land, wood, all.cast, pose, true, clip ? receives : undefined),
      (clip: boolean) => boughs(land, all.cast, pose, clip ? receives : undefined),
    ]
    for (const draw of select) {
      const raw = draw(false),
        guarded = draw(true)
      assert.ok(raw.visible > 0 && guarded.visible === raw.visible)
      assert.deepEqual(
        guarded.all.subarray(0, guarded.visible * 8),
        raw.all.subarray(0, raw.visible * 8),
      )
      assert.ok(guarded.all.length <= raw.all.length)
      if (yaw === p.yaw) assert.ok(guarded.all.length < raw.all.length * 0.55)
    }
  }
})
