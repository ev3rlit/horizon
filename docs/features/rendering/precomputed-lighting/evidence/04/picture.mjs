// Native display values only. Measurements are made in the pixel grid of the original image.
import assert from 'node:assert/strict'
export function distribution({ width: w, height: h, data }, [x, y, width, height] = [0, 0, w, h]) {
  assert(x >= 0 && y >= 0 && x + width <= w && y + height <= h)
  const counts = new Uint32Array(256)
  let sum = 0,
    sum2 = 0
  for (let j = y; j < y + height; j++)
    for (let i = x; i < x + width; i++) {
      const k = 4 * (j * w + i)
      const v = Math.round(0.2126 * data[k] + 0.7152 * data[k + 1] + 0.0722 * data[k + 2])
      counts[v]++
      sum += v
      sum2 += v * v
    }
  const n = width * height
  const q = (f) => {
    let m = 0
    return counts.findIndex((c) => (m += c) >= f * n)
  }
  const mean = sum / n
  return {
    mean,
    sd: Math.sqrt(Math.max(0, sum2 / n - mean ** 2)),
    low: q(0.01),
    mid: q(0.5),
    high: q(0.99),
    black: counts[0] / n,
    white: counts[255] / n,
  }
}
