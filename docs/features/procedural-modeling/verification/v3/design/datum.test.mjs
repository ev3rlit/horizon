// 02 reference checks. No runtime, tessellator, renderer or GPU.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const path = (name) => fileURLToPath(new URL(name, import.meta.url))
const d = JSON.parse(readFileSync(path('datum.json'), 'utf8'))
const { vehicle: v, anchors: a, camera: c } = d
const near = (x, y, eps = 1e-9) => assert.ok(Math.abs(x - y) <= eps, [x, y].join(' vs '))
const mix = (a, b, t) => a + (b - a) * t
const lerp = (a, b, t) => a.map((x, i) => mix(x, b[i], t))
const norm = (u, v) => Math.hypot(...u.map((x, k) => x - v[k]))
// Parse the closed absolute drawing paths. Use de Casteljau, independent of product patches.
function outline(s) {
  const tok = s.split(/\s+/)
  const point = () => [Number(tok.shift()), Number(tok.shift())]
  assert.equal(tok.shift(), 'M')
  const data = [point()]
  while (tok.length) {
    const op = tok.shift()
    if (op === 'Z') {
      assert.equal(tok.length, 0)
      assert.deepEqual(data.at(-1), data[0])
      return data
    }
    if (op === 'L') data.push(point())
    else {
      assert.equal(op, 'C')
      const p = data.at(-1),
        q = point(),
        r = point(),
        s = point()
      for (let i = 1; i <= 256; i++) {
        const t = i / 256,
          b = lerp(q, r, t)
        data.push(lerp(lerp(lerp(p, q, t), b, t), lerp(b, lerp(r, s, t), t), t))
      }
    }
  }
  assert.fail('open mask')
}
test('The four fixed body masks fit the orthographic frame at one common scale', () => {
  const px = c.bodyPixels / v.length
  const expected = {
    side: [-1980, 1980, 160, 1390],
    plan: [-1980, 1980, -920, 920],
    front: [-920, 920, 160, 1390],
    rear: [-920, 920, 160, 1390],
  }
  assert.deepEqual(Object.keys(d.masks), Object.keys(expected))
  for (const [id, s] of Object.entries(d.masks)) {
    const p = outline(s),
      x = p.map((q) => q[0]),
      y = p.map((q) => q[1])
    assert.deepEqual([Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)], expected[id])
    for (const [u, w] of p) {
      assert.ok(Math.abs(u * px) < c.width / 2)
      assert.ok(Math.abs((w - (id === 'plan' ? 0 : c.sideTargetHeight)) * px) < c.height / 2)
    }
  }
  assert.equal(v.height, 1390)
  assert.equal(v.width, 1840)
  assert.equal(v.clearance, 160)
  near(px * 3960, 3000)
  assert.equal(d.masks.front, d.masks.rear)
})
test('Hub centres, wheel envelope and the four opening crowns agree with the datum', () => {
  assert.equal(a.frontLeftHub[2] - a.rearLeftHub[2], v.wheelbase)
  const profile = outline(d.masks.side)
  for (const [x, y, z] of [a.frontLeftHub, a.rearLeftHub]) {
    assert.equal(x, -v.track / 2)
    assert.equal(y - v.tireRadius, 0)
    const arch = profile.filter(([u, h]) => Math.abs(u + z) <= 384 && h < 750)
    assert.ok(arch.length > 500)
    for (const [u, h] of arch) {
      const clearance =
        Math.hypot(u + z, h - y) - Math.hypot(v.tireRadius, v.tireWidth / 2) - d.edits.travel
      assert.ok(clearance > 12)
    }
    assert.ok(arch.some(([u, h]) => u === -z && h === 710))
  }
  assert.equal(v.width / 2 - v.track / 2 - v.tireWidth / 2, 48)
})
test('Stationary cameras and moving reference samples are finite and reproducible', () => {
  assert.equal(Object.keys(d.shots).length, 12)
  for (const [eye, target, fov] of Object.values(d.shots)) {
    assert.ok(norm(eye, target) > 0 && fov > 0 && fov < 90)
    assert.ok(eye[0] !== target[0] || eye[2] !== target[2])
  }
  const [start, end] = d.sweep.knots
  for (let i = 0; i < d.sweep.frames; i++) {
    const t = i / (d.sweep.frames - 1)
    const distance = norm(lerp(start[0], end[0], t), lerp(start[1], end[1], t))
    assert.ok(distance > 500 && distance < 850)
  }
  const { frames, knots, rollTurns } = d.motion
  assert.equal(d.sweep.frames, 120)
  assert.deepEqual(
    knots.map((k) => k[0]),
    [0, 199, 399, 599],
  )
  let count = 0
  for (let i = 0; i < frames; i++) {
    const j = knots.findIndex((k) => k[0] >= i)
    const a = knots[Math.max(0, j - 1)],
      b = knots[j]
    const t = j ? (i - a[0]) / (b[0] - a[0]) : 0
    const [, r, y, p, x0, y0, z0, steer, travel] = lerp(a, b, t * t * (3 - 2 * t))
    const yaw = (y * Math.PI) / 180,
      pitch = (p * Math.PI) / 180
    const eye = [
      x0 + r * Math.cos(pitch) * Math.sin(yaw),
      y0 + r * Math.sin(pitch),
      z0 + r * Math.cos(pitch) * Math.cos(yaw),
    ]
    near(norm(eye, [x0, y0, z0]), r)
    assert.ok(Math.abs(steer) <= 0.550001 && Math.abs(travel) <= 30)
    count++
  }
  assert.equal(count, 600)
  assert.equal(rollTurns, 4)
})
test('The committed plate can be regenerated from the independent design data', () => {
  assert.equal(
    execFileSync(process.execPath, [path('plate.mjs')], { encoding: 'utf8' }),
    readFileSync(path('plate.svg'), 'utf8'),
  )
})
