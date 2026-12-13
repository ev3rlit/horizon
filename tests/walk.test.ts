import assert from 'node:assert/strict'
import { test } from 'node:test'
import { trailGuide, trailWalker, type Trail } from '../src/engine/index'

const track: Trail = {
  points: [
    [-18, 8],
    [1, 4],
    [2, -1],
    [2, -20],
    [42, -17],
    [71, -36],
  ],
  width: 1.8,
  depth: 0.13,
}
test('Stations are metres in the horizontal plane. The projection inverts a visit.', () => {
  const rule = trailGuide(track)
  assert.ok(rule.length > 100)
  assert.deepEqual(rule.point(-12), track.points[0])
  assert.deepEqual(rule.point(rule.length + 5), track.points.at(-1))
  assert.equal(rule.stations.at(-1), rule.length)
  for (let i = 0; i < rule.length; i += 0.17) {
    const p = rule.point(i)
    const nearest = rule.nearest(...p)
    assert.ok(nearest.distance < 1e-10)
    assert.ok(Math.abs(nearest.station - i) < 1e-10)
    assert.ok(Math.hypot(...rule.point(i + 1).map((v, k) => v - p[k])) <= 1.000000001)
  }
  const flat = trailGuide({
    ...track,
    points: [
      [0, 0],
      [0, 7],
      [0, 110],
    ],
  })
  assert.equal(flat.length, 110)
  const n = flat.nearest(-3, 43.1)
  assert.equal(n.distance, 3)
  assert.ok(Math.abs(n.station - 43.1) < 1e-8)
  assert.throws(() => rule.point(NaN), RangeError)
  assert.throws(() => rule.nearest(43, Infinity), RangeError)
})
test('Trail views keep a stable height and forward or reverse orientation, including endpoints', () => {
  const rule = trailGuide({
    ...track,
    points: [
      [3, -55],
      [3, -4],
      [3, 0],
    ],
  })
  const ground = (x: number, z: number) => x - 1.8 * z
  for (const distance of [0, 2, 31.4, rule.length]) {
    const a = rule.pose(distance, ground)
    const b = rule.pose(distance, ground, { reverse: true, height: 6, fov: 22 })
    assert.equal(a.eye[1], ground(a.eye[0], a.eye[2]) + 1.7)
    assert.equal(b.eye[1], ground(a.eye[0], a.eye[2]) + 6)
    assert.equal(b.fov, 22)
    assert.ok(a.target[2] > a.eye[2] && b.target[2] < b.eye[2])
    assert.ok(Math.abs((a.target[1] - a.eye[1]) / 90 + 0.15) < 1e-9)
    assert.ok(Math.abs((b.target[1] - b.eye[1]) / 90 - 0.18) < 1e-9)
  }
  const turn = trailGuide({
    ...track,
    points: [
      [0, 0],
      [0, 1],
      [0, 0],
      [0, 1],
      [0, 0],
    ],
  })
  for (const d of [0, 1, 2, 3, 4]) {
    const pose = turn.pose(d, ground)
    assert.ok(pose.target.every(Number.isFinite))
    assert.ok(Math.hypot(...pose.target.map((v, k) => v - pose.eye[k])) >= 89)
  }
  assert.throws(() => rule.pose(3, ground, { height: -1 }), RangeError)
  assert.throws(() => rule.pose(3, ground, { fov: 140 }), RangeError)
})
test('Looking around and changing speed does not dislodge a walker or flip the camera at the yaw seam', () => {
  const guide = trailGuide({
    ...track,
    points: [
      [0, 0],
      [1, 20],
      [-1, 40],
      [0, 65],
    ],
  })
  const bed = (x: number, z: number) => 5 + 0.1 * z + Math.sin(x) * 0.12
  const walker = trailWalker(guide, bed, 3.5)
  const c = walker.camera
  c.look(42, -16)
  c.fov = 37
  const pose = c.pose()
  const start = walker.location
  let yaw = c.yaw
  for (let i = 0; i < 50; i++) {
    walker.advance(1)
    assert.ok(Math.abs(c.yaw - yaw) < 0.2)
    assert.equal(c.eye[1], bed(c.eye[0], c.eye[2]) + 1.7)
    yaw = c.yaw
  }
  walker.advance(-50)
  assert.deepEqual(walker.location, start)
  assert.deepEqual(c.eye, pose.eye)
  assert.equal(c.fov, 37)
  assert.ok(c.pose().target.every((v, i) => Math.abs(v - pose.target[i]) < 1e-9))
  walker.advance(300, 1)
  assert.equal(walker.location.station, guide.length)
  assert.equal(c.clearance, 2.7)
  assert.throws(() => walker.advance(NaN), RangeError)
  assert.throws(() => walker.advance(0, Infinity), RangeError)
  const b = trailWalker(guide, bed, guide.length, true)
  b.advance(5.3)
  assert.equal(b.location.station, guide.length - 5.3)
  b.advance(100)
  assert.equal(b.location.station, 0)
})
