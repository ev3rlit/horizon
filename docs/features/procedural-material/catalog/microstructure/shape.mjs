// The same relief is seen close up and at a distance. A dot product of
// height mixtures is a small quadratic form. Fit the spatial relationships
// once per scale and direction, without keeping a raster in the material.
import assert from 'node:assert/strict'

function centered(v) {
  const x = Float64Array.from(v)
  const mu = x.reduce((s, f) => s + f, 0) / x.length
  for (let i = 0; i < x.length; i++) x[i] -= mu
  return x
}
function dot(a, b) {
  let value = 0
  for (let i = 0; i < a.length; i++) value += a[i] * b[i]
  return value
}
function form(a, b) {
  const terms = a.map((x) => b.map((y) => dot(x, y)))
  return (v) => {
    let sum = 0
    for (let i = 0; i < v.length; i++) sum += v[i] * dot(terms[i], v)
    return sum
  }
}
function differences(a, width, dx, dy) {
  const data = new Float64Array((width - dx) * (a.length / width - dy))
  let k = 0
  for (let j = 0; j < a.length - dy * width; j += width)
    for (let i = j; i < j + width - dx; i++) data[k++] = a[i] - a[i + dx + width * dy]
  return data
}

// Structure tensor and directional semivariogram relative to the variance.
// The former distinguishes diagonal joints and crossed textures. The latter
// keeps the intended intervals between raised or recessed areas.
export function statistics(columns, width, extentM) {
  const n = columns[0].length
  assert.ok(columns.every((v) => v.length === n) && n % width === 0)
  const centeredHeight = columns.map(centered)
  const variance = form(centeredHeight, centeredHeight)
  const dx = width / extentM[0],
    dy = n / width / extentM[1]
  const slope = (dir) =>
    columns.map((v) => {
      const g = new Float64Array(n)
      for (let j = 0; j < n - width; j += width) {
        for (let i = j; i < j + width - 1; i++)
          g[i] = dir ? (v[i + width] - v[i]) * dy : (v[i + 1] - v[i]) * dx
      }
      return g
    })
  const x = slope(0),
    y = slope(1)
  const xx = form(x, x),
    xy = form(x, y),
    yy = form(y, y)
  const gaps = [2, 8, 32]
    .flatMap((length) => [
      [length, 0],
      [0, length],
    ])
    .filter(([a, b]) => a < width && b < n / width)
    .map(([a, b]) => {
      const d = columns.map((v) => differences(v, width, a, b))
      const power = form(d, d)
      const scale = n / (2 * d[0].length)
      return (w) => scale * power(w)
    })
  return (v) => {
    assert.equal(v.length, columns.length)
    const p = xx(v),
      q = yy(v)
    const energy = Math.max(1e-24, p + q)
    const power = Math.max(1e-24, variance(v))
    return [(p - q) / energy, (2 * xy(v)) / energy, ...gaps.map((k) => k(v) / power)]
  }
}
export function spatialFit(columns, reference) {
  const { width, extentM, heightM } = reference
  const model = statistics(columns, width, extentM)
  const expected = statistics([heightM], width, extentM)([1])
  return (weights) => {
    const h = model(weights)
    const direction = Math.hypot(expected[0] - h[0], expected[1] - h[1]) / 2
    let spacing = 0
    for (let i = 2; i < h.length; i++) spacing += Math.abs(h[i] - expected[i])
    return (spacing / (h.length - 2) + direction) * 0.5
  }
}

export function joinQuadrants(tiles, side) {
  assert.equal(tiles.length, 4 * side * side)
  const out = new Float64Array(tiles.length)
  for (let pane = 0; pane < 4; pane++) {
    const top = pane >= 2 ? side : 0
    const left = (pane % 2) * side
    for (let j = 0; j < side; j++) {
      const from = (pane * side + j) * side
      out.set(tiles.subarray(from, from + side), (top + j) * 2 * side + left)
    }
  }
  return out
}
