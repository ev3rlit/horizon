import { PNG } from 'pngjs'
import assert from 'node:assert/strict'

// Measure opaque PNGs without assuming identical projection or sampling.
export function measureRGB(a, b) {
  const src = PNG.sync.read(a),
    dest = PNG.sync.read(b)
  const { width, height } = src
  assert.equal(dest.width, width)
  assert.equal(dest.height, height)
  const bins = new Uint32Array(256)
  let sum = 0,
    luma = 0,
    square = 0,
    max = 0
  for (let i = 0; i < src.data.length; i += 4) {
    const value = src.data[i] * 0.2126 + src.data[i + 1] * 0.7152 + src.data[i + 2] * 0.0722
    luma += value
    square += value * value
    if (src.data[i + 3] !== 255 || dest.data[i + 3] !== 255) assert.fail('unexpected transparent pixel')
    for (let j = i; j < i + 3; j++) {
      const error = Math.abs(src.data[j] - dest.data[j])
      bins[error]++
      sum += error
      max = Math.max(max, error)
    }
  }
  const n = width * height
  const sigma = Math.sqrt(square / n - (luma / n) ** 2)
  const mean = sum / (n * 3)
  let count = 0,
    p99 = 0
  for (; p99 < 256; p99++) {
    count += bins[p99]
    if (count >= 0.99 * n * 3) break
  }
  return { width, height, mean, p99, max, sigma }
}

// Acceptance for repeat renders on a fixed API, device and color pipeline.
export function compare(a, b, meanLimit = 0.5, p99Limit = 3) {
  const stats = measureRGB(a, b)
  const { mean, p99, sigma } = stats
  assert.ok(sigma > 12, 'Blank image or insufficient tonal range: ' + sigma)
  assert.ok(mean <= meanLimit && p99 <= p99Limit, JSON.stringify(stats))
  return stats
}
