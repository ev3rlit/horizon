// Independent ray/slab oracle in front-plane pixel units. Each lane stays
// wholly inside its own quadrant even at its turning points.
import assert from 'node:assert/strict'

function bounds(seq) {
  const phase = Math.max(0, Math.min(120, seq - 119)) % 60
  const u = Math.min(phase, 60 - phase) / 15 - 1
  return [
    [-80.8 + 33.3 * u, -45.7, 11.3, 23.6],
    [79.7, -45.6 + 19.3 * u, 31.25, 9.4],
    [-80.9 + 32.4 * u, 44.6 + 16.4 * u, 16.1, 12.2],
    [80.4 - 30.5 * u, 44.1 + 17.8 * u, 13.4, 13.6],
  ].map(([x, y, a, b]) => [x - a, x + a, y - b, y + b])
}

function first(b, dx, dy, margin) {
  let lo = 4,
    hi = 4.0625
  for (let axis = 0; axis < 2; axis++) {
    const v = axis ? dy : dx
    const a = b[axis * 2] - margin,
      c = b[axis * 2 + 1] + margin
    if (!v) {
      if (a > 0 || c < 0) return 8
      continue
    }
    const t0 = (a * 4) / v,
      t1 = (c * 4) / v
    lo = Math.max(lo, Math.min(t0, t1))
    hi = Math.min(hi, Math.max(t0, t1))
    if (hi < lo) return 8
  }
  return lo
}

export function rays(depth, w, h, seq, mode) {
  assert.equal(depth.length, w * h)
  const index = (seq % (mode.startsWith('up') ? 18 : 8)) + 1
  function halton(base) {
    if (mode === 'reference') return 0
    let v = -0.5
    for (let k = index, d = base; k > 0; k = Math.floor(k / base), d *= base) v += (k % base) / d
    return v
  }
  const jx = halton(2),
    jy = halton(3)
  const rects = bounds(seq)
  const sx = 320 / w,
    sy = 180 / h
  const margin = (Math.max(sx, sy) * (4.0625 / 4)) / 256
  let sides = 0,
    edges = 0
  for (let y = 0; y < h; y++) {
    const dy = (y + 0.5 - jy) * sy - 90
    for (let x = 0; x < w; x++) {
      const dx = (x + 0.5 - jx) * sx - 160
      const b = rects[Number(dx >= 0) + 2 * Number(dy >= 0)]
      const z = 0.04 / depth[y * w + x]
      assert(Number.isFinite(z))
      const expected = first(b, dx, dy, 0)
      if (Math.abs(z - expected) > 1e-4) {
        // Near a projected edge compare the closest and farthest intersections
        // within a single subpixel. Never accept an intermediate wall depth.
        const near = first(b, dx, dy, margin),
          far = first(b, dx, dy, -margin)
        const possible =
          z >= near - 1e-4 && z <= far + 1e-4 && (Math.abs(z - 8) <= 1e-4 || z <= 4.0625 + 1e-4)
        assert(possible, JSON.stringify({ mode, seq, x, y, z, expected, near, far }))
        edges++
      }
      if (z > 4.0001 && z < 7) sides++
    }
  }
  return { sides, edges, n: w * h }
}
