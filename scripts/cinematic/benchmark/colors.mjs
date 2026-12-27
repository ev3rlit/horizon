/** Diagnostics only. Compare RGB8, excluding the marker, alpha and unused canvas. */
import assert from 'node:assert/strict'

export function region(image, left, width, height) {
  assert([left, width, height].every(Number.isSafeInteger))
  assert(left >= 0 && width > 0 && height > 0 && left + width <= image.width && height <= image.height)
  const rgb = Buffer.alloc(width * height * 3)
  for (let i = 0; i < width * height; i++) {
    const at = 4 * (left + (i % width) + Math.floor(i / width) * image.width)
    rgb[3 * i] = image.data[at]
    rgb[3 * i + 1] = image.data[at + 1]
    rgb[3 * i + 2] = image.data[at + 2]
  }
  return rgb
}

export function difference(a, b, width) {
  assert(a instanceof Uint8Array && b instanceof Uint8Array)
  assert(Number.isInteger(width) && width > 0 && a.length > 0 && a.length % (3 * width) === 0)
  assert.equal(a.length, b.length)
  const bins = new Uint32Array(256)
  let first,
    total = 0,
    maximum = 0,
    changed = 0
  for (let i = 0; i < a.length; i++) {
    const error = Math.abs(a[i] - b[i])
    if (error) {
      changed++
      const pixel = Math.floor(i / 3)
      first ??= {
        x: pixel % width,
        y: Math.floor(pixel / width),
        channel: 'RGB'[i % 3],
        a: a[i],
        b: b[i],
      }
      maximum = Math.max(maximum, error)
    }
    total += error
    bins[error]++
  }
  let n = 0
  const p99 = bins.findIndex((k) => (n += k) >= Math.ceil(a.length * 0.99))
  return {
    first,
    components: a.length,
    changed,
    mean: total / a.length,
    p99,
    maximum,
    histogram: Array.from(bins),
  }
}
