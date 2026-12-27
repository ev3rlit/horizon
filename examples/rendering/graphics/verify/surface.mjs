// An independent camera and ray test for the samples frozen before the road runs.
// All coordinates come from input.json and the pixel index, never the depth buffer.
import assert from 'node:assert/strict'
import { checkStats, near } from './clock.mjs'

export const cameraZ = (seq) => (-Math.max(0, Math.min(120, seq - 119)) * 46) / 60

// Intersect each box face directly, and intersect spheres by measuring
// perpendicular distance to the ray. t is forward distance in metres.
export function cast(input, seq, dx, dy) {
  const z = cameraZ(seq)
  const eye = input.route.eye
  // The central flat lane ends at |x|=2.75. The two shoulders have a flat
  // top at 1/16 m from 3.25 to 4.5 m. Classify by geometry, not the saved ID.
  const shoulderX = Math.abs((dx * (eye - 1 / 16)) / dy)
  const elevated = shoulderX >= 3.25 && shoulderX <= 4.5
  assert(elevated || Math.abs((dx * eye) / dy) < 2.75, 'sample outside either flat surface')
  const floor = (eye - (elevated ? 0.0625 : 0)) / dy
  let t = floor,
    id = elevated ? 'raised' : 'bed'
  for (const box of input.boxes) {
    const [cx, cy, cz] = box.position,
      [w, h, d] = box.scale
    if (z - cz - d / 2 > t || z - cz + d / 2 < 0.04) continue
    // Only faces pointing towards the camera can be the first crossing.
    const faces = [(cx - (Math.sign(dx) * w) / 2) / dx, (eye - cy - h / 2) / dy, z - cz - d / 2]
    for (const s of faces) {
      if (
        s >= 0.04 &&
        s < t &&
        Math.abs(s * dx - cx) <= w / 2 + 1e-12 &&
        Math.abs(eye - s * dy - cy) <= h / 2 + 1e-12 &&
        Math.abs(z - s - cz) <= d / 2 + 1e-12
      ) {
        t = s
        id = box.id
      }
    }
  }
  for (const sphere of input.spheres) {
    const [x, y, cz] = sphere.position
    const l2 = 1 + dx * dx + dy * dy
    const mid = (x * dx + (eye - y) * dy + z - cz) / l2
    const distance = Math.hypot(dx * mid - x, eye - dy * mid - y, z - mid - cz)
    if (distance > sphere.radius) continue
    const half = Math.sqrt((sphere.radius ** 2 - distance ** 2) / l2)
    const hit = mid - half < 0.04 ? mid + half : mid - half
    if (hit >= 0.04 && hit < t) {
      t = hit
      id = sphere.id
    }
  }
  return { id, reverse: input.route.near / t }
}

function shift(index, base) {
  return [...index.toString(base)].reduce((n, digit) => (n + Number(digit)) / base, 0) - 0.5
}

export function checkRays(input, spec, mask) {
  const { height, settings } = spec
  const unit = Math.tan(input.route.fov / 2)
  function hit(seq, pixel, [w, h], temporal) {
    assert(Number.isInteger(pixel) && pixel >= 0 && pixel < w * h)
    const index = 1 + (seq % Math.floor(8 * (height / h) ** 2))
    const u = ((pixel % w) + 0.5 - (temporal ? shift(index, 2) : 0)) / w
    const v = (Math.floor(pixel / w) + 0.5 - (temporal ? shift(index, 3) : 0)) / h
    const vertical = unit * (2 * v - 1)
    return { ...cast(input, seq, ((2 * u - 1) * unit * 16) / 9, vertical), vertical }
  }
  assert.equal(mask.frames.length, 240)
  for (const { inner, mode, temporal, points } of settings) {
    assert.equal(mask.points[mode].length, 240)
    assert.equal(mask.points[mode].flat().length, points)
    mask.points[mode].forEach((samples, i) => {
      assert(samples.some((s) => s[1] === 'raised') && samples.some((s) => s[1] === 'bed'))
      for (const [pixel, id, reverse, vertical] of samples) {
        const expected = hit(i + 60, pixel, inner, temporal)
        assert.equal(id, expected.id)
        near(reverse, expected.reverse, 'reverse depth')
        near(vertical, expected.vertical, 'camera slope')
      }
    })
  }
  const size = [(height * 16) / 9, height]
  for (const [i, frame] of mask.frames.entries()) {
    const { seq, edges, reveals, still } = frame
    assert.equal(seq, i + 60)
    for (const [pixel, id, depth] of edges) {
      const ray = hit(seq, pixel, size)
      assert.equal(id, ray.id)
      near(depth, ray.reverse, 'edge')
    }
    for (const [pixel, previous, age] of reveals) {
      assert([0, 1, 2].includes(age) && previous !== 'bed')
      assert.equal(hit(seq - age - 1, pixel, size).id, previous)
      assert.equal(hit(seq, pixel, size).id, 'bed')
      if (age)
        assert(mask.frames[i - age].reveals.some(([p, id, a]) => p === pixel && id === previous && !a))
    }
    assert.deepEqual(still, seq < 120 ? mask.frames[0].still : seq >= 240 ? mask.frames[180].still : [])
    for (const pixel of still) assert.equal(hit(seq, pixel, size).id, 'bed')
  }
}

export function inspectDepth(layers, points) {
  assert.equal(layers.length, points.length, 'missing depth samples')
  let contacts = 0,
    maxContact = 0,
    maxRelative = 0
  layers.forEach((value, i) => {
    const [, id, expected, slope] = points[i]
    assert(Number.isFinite(value) && value > 0 && value <= 1)
    const relative = Math.abs(expected - value) / expected
    assert(relative <= 0.001, 'depth mismatch ' + id)
    maxRelative = Math.max(relative, maxRelative)
    if (id === 'bed' || id === 'raised') {
      const height = 1.6 - (0.04 / value) * slope
      maxContact = Math.max(maxContact, Math.abs(height - (id === 'raised' ? 0.0625 : 0)))
      contacts++
    }
  })
  assert(contacts > 0 && maxContact <= 0.001, 'missing contact or error above 1 mm')
  return { contacts, maxContact, maxRelative }
}

const mean = (xs) => xs.reduce((n, x) => n + x, 0) / xs.length
export function surface(data, reference, mask) {
  const { pixels, metrics, mode } = data
  assert.equal(pixels.length, 240)
  const periods = [[], []],
    edges = [],
    ages = [[], [], []]
  let count = 0,
    contacts = 0,
    max = 0
  for (const [i, { seq, depth, values }] of pixels.entries()) {
    const selected = mask.frames[i],
      ref = reference[i]
    assert(seq === i + 60 && ref.seq === seq && selected.seq === seq)
    const distances = inspectDepth(values.layers, mask.points[mode][i])
    assert(depth.first === null && depth.mismatches === 0 && depth.contacts === distances.contacts)
    near(depth.maxRelative, distances.maxRelative, 'relative error')
    near(depth.maxContact, distances.maxContact, 'height')
    count += values.layers.length
    contacts += distances.contacts
    max = Math.max(max, distances.maxContact)
    for (const k of ['edges', 'reveals', 'still']) {
      assert.equal(values[k].length, selected[k].length)
      assert(values[k].every(Number.isFinite))
    }
    values.edges.forEach((v, j) => edges.push(Math.abs(v - ref.values.edges[j])))
    values.reveals.forEach((v, j) =>
      ages[selected.reveals[j][2]].push(Math.abs(v - ref.values.reveals[j])),
    )
    // Independent online variance per stationary pixel; don't pool the two stops.
    const stop = periods[seq < 120 ? 0 : 1]
    values.still.forEach((v, j) => {
      const s = (stop[j] ??= { n: 0, mean: 0, m2: 0 })
      const delta = v - s.mean
      s.mean += delta / ++s.n
      s.m2 += delta * (v - s.mean)
    })
  }
  const sd = periods.map((stop) =>
    stop.map((s) => {
      assert.equal(s.n, 60)
      return Math.sqrt(s.m2 / s.n)
    }),
  )
  const deviation = mean(sd.flat())
  sd.forEach((stop, i) => near(metrics.periods[i], mean(stop), 'still stop'))
  near(metrics.deviation, deviation, 'still')
  const reveal = checkStats(metrics.revealed, ages.flat()).p95
  ages.forEach((errors, i) => checkStats(metrics.byAge[i], errors))
  const edge = checkStats(metrics.edges, edges).p95
  near(data.contact, max, 'peak height')
  assert.equal(data.mismatch, 0)
  return { count, contacts, max, deviation, reveal, edge }
}
