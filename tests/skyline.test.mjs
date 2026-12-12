import test from 'node:test'
import assert from 'node:assert/strict'
import { horizon, scout, appendViews, alignViews } from '../scripts/skyline.mjs'

test('a low slope behind a nearby ridge stays hidden, including a water level', () => {
  const eye = [0, 10, 0]
  const direction = [1, 0]
  const ridge = horizon(eye, direction, (x) => (x < 250 ? 10 + 0.4 * x : 10 + 0.3 * x), -Infinity)
  assert.ok(Math.abs(ridge.peak - (180 / Math.PI) * Math.atan(0.4)) < 1e-8)
  assert.equal(ridge.middle, 0)
  assert.equal(ridge.far, 0)
  assert.ok(ridge.range < 250)
  const water = horizon(eye, direction, () => -1500, 0)
  assert.equal(water.range, 6400)
  assert.ok(Math.abs(water.peak - (180 / Math.PI) * Math.atan(-10 / 6400)) < 1e-10)
  const distant = horizon(eye, direction, (x) => (x < 2000 ? 0 : 10 + 0.5 * x), 0)
  assert.ok(distant.far > 25)
})

test('scouting skips submerged, occluded and featureless sites and respects bounds', () => {
  const settings = { height: () => 0, sites: 4 }
  assert.deepEqual(scout(settings), [])
  assert.deepEqual(scout({ ...settings, level: 50 }), [])
  assert.deepEqual(scout({ ...settings, ceiling: 12 }), [])
  assert.deepEqual(scout({ ...settings, bounds: [[0, 0, 0, 20000]] }), [])
  for (const invalid of [
    { sites: 0 },
    { sites: 2049 },
    { count: 0 },
    { clearance: 0 },
    { ceiling: NaN },
  ]) {
    assert.throws(() => scout({ ...settings, ...invalid }), RangeError)
  }
})

test('the same height field gives repeatable, spaced views whose poses fit the gate', () => {
  const height = (x, z) => {
    assert.ok(Math.max(Math.abs(x), Math.abs(z)) < 16000)
    return 290 * Math.cos(0.0012 * x) + 340 * Math.sin(0.0009 * z)
  }
  const options = { height, sites: 48, clearance: 50, level: -250, ceiling: 400, count: 5 }
  const candidates = scout(options)
  assert.equal(candidates.length, 5)
  assert.deepEqual(scout({ ...options, count: 3 }), candidates.slice(0, 3))
  for (const [index, { eye, target, fov, orientation, far }] of candidates.entries()) {
    const [x, y, z] = eye
    assert.ok(y <= 400 && y >= -200)
    assert.ok(Math.abs(y - height(x, z) - 50) < 1e-8)
    assert.ok(Math.abs(Math.hypot(target[0] - x, target[2] - z) - 2000) < 1e-6)
    assert.ok(Number.isFinite(target[1]))
    assert.equal(fov, 41)
    assert.ok(orientation >= 0 && orientation < 96 && far >= 6)
    for (const other of candidates.slice(0, index)) {
      assert.ok(Math.hypot(other.eye[0] - x, other.eye[2] - z) >= 2400)
    }
  }
  const first = candidates[0]
  const clipped = scout({ ...options, bounds: [[...first.eye, 1]] })
  assert.ok(!clipped.some((p) => p.eye[0] === first.eye[0] && p.eye[2] === first.eye[2]))
})

test('refinement restores the ground offset, preserves pitch, and rechecks the terrain and obstacles', () => {
  const views = [0, 10, 20, 30].map((x) => ({ eye: [x, 56, 0], target: [30, 30, 250] }))
  const result = alignViews(views, {
    height: (x) => (x === 0 ? -1 : 2 * x),
    level: 0,
    clearance: 2,
    ceiling: 60,
    bounds: [[20, 42, 0, 1]],
  })
  assert.equal(result.length, 1)
  assert.deepEqual(result[0].eye, [10, 22, 0])
  assert.deepEqual(result[0].target, [30, -4, 250])
  assert.deepEqual(result[0].initialEye, [10, 56, 0])
  assert.deepEqual(views[1], { eye: [10, 56, 0], target: [30, 30, 250] })
})

test('adding viewpoints preserves existing names, camera track and photo references', () => {
  const doc = {
    architecture: { features: [{ id: 'vista-1' }] },
    meadows: [{ id: 'vista-3' }],
    rocks: [{ id: 'vista-2' }],
    camera: [{ at: 0 }],
    bookmarks: [{ id: 'vista-4', reference: 'fold-08' }],
  }
  const view = { eye: [1, 20, 3], target: [0, -20, -1], fov: 41, orientation: 24 }
  const next = appendViews(doc, [view], 42)
  assert.deepEqual(next.camera, doc.camera)
  assert.equal(doc.bookmarks.length, 1)
  assert.deepEqual(next.bookmarks[0], doc.bookmarks[0])
  assert.equal(next.bookmarks[1].id, 'vista-5')
  assert.equal(next.bookmarks[1].frame, 42)
  assert.deepEqual(next.bookmarks[1].eye, view.eye)
  assert.throws(() => appendViews(doc, Array(64).fill(view), 42), RangeError)
})
