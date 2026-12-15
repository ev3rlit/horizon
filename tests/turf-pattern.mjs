import { PNG } from 'pngjs'

// Residual luminance against a local box mean suppresses sunlight and
// large-scale terrain undulation. The test must also report its RMS:
// blurring away all the texture is not a useful anti-tiling technique.
export function residual({ width: w, height: h, data }, radius = 12) {
  const values = new Float32Array(w * h)
  const stride = w + 1,
    integral = new Float64Array(stride * (h + 1))
  for (let y = 0; y < h; y++) {
    let row = 0
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const l = 0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2]
      values[i] = l
      row += l
      integral[(y + 1) * stride + x + 1] = row + integral[y * stride + x + 1]
    }
  }
  let energy = 0
  for (let y = 0; y < h; y++) {
    const s = Math.max(0, y - radius),
      n = Math.min(h, y + radius + 1)
    for (let x = 0; x < w; x++) {
      const a = Math.max(0, x - radius),
        b = Math.min(w, x + radius + 1)
      const total =
        integral[n * stride + b] +
        integral[s * stride + a] -
        integral[n * stride + a] -
        integral[s * stride + b]
      const i = y * w + x
      values[i] -= total / ((b - a) * (n - s))
      energy += values[i] ** 2
    }
  }
  return { values, w, h, rms: Math.sqrt(energy / values.length) }
}
export function correlation({ values, w, h }, dx, dy) {
  let u = 0,
    v = 0,
    uu = 0,
    vv = 0,
    uv = 0,
    count = 0
  const x0 = Math.max(0, -dx),
    y0 = Math.max(0, -dy)
  const n = Math.min(w, w - dx),
    m = Math.min(h, h - dy)
  for (let y = y0; y < m; y += 2)
    for (let x = x0; x < n; x += 2) {
      const k = y * w + x
      const a = values[k],
        b = values[k + dy * w + dx]
      u += a
      v += b
      uu += a * a
      vv += b * b
      uv += a * b
      count++
    }
  if (!count) return null
  const denom = Math.sqrt(Math.max(0, uu - (u * u) / count) * Math.max(0, vv - (v * v) / count))
  return denom > 0 ? (uv - (u * v) / count) / denom : null
}
export function patternMetrics(image, widthMetres = 324) {
  const data = PNG.sync.read(image)
  const scale = data.width / widthMetres
  const high = residual(data, Math.max(2, Math.round(2 * scale)))
  function peak(metres, x, z) {
    let best = null
    const u = Math.round(scale * metres * x),
      v = Math.round(scale * metres * z)
    for (let dx = u - 2; dx <= u + 2; dx++)
      for (let dy = v - 2; dy <= v + 2; dy++) {
        const r = correlation(high, dx, dy)
        if (r !== null && (!best || best.r < r)) best = { dx, dy, r }
      }
    if (!best) throw Error('잔디의 밝기 분산을 측정할 수 없습니다.')
    return best
  }
  const length = 0.77 ** 2 + 0.638 ** 2
  return {
    rms: high.rms,
    fine: [peak(8.1, 1, 0), peak(8.1, 0, 1)],
    wide: [peak(29, 0.77 / length, -0.638 / length), peak(29, 0.638 / length, 0.77 / length)],
  }
}
