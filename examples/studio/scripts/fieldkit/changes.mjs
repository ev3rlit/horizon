import { PNG } from 'pngjs'
import assert from 'node:assert/strict'

// Display-referred RGB, after lighting, tone mapping and bloom. Keep the
// same curve for every scene, including frames with very small changes.
export function changes(before, after) {
  const a = PNG.sync.read(before)
  const b = PNG.sync.read(after)
  const { width, height } = a
  assert.deepEqual([b.width, b.height], [width, height])
  const histogram = new Uint32Array(256)
  const out = new PNG({ width, height })
  let sum = 0
  for (let i = 0; i < a.data.length; i += 4) {
    if (a.data[i + 3] !== 255 || b.data[i + 3] !== 255) throw new Error('불투명한 PNG가 필요합니다.')
    let peak = 0
    for (let j = i; j < i + 3; j++) {
      const d = Math.abs(a.data[j] - b.data[j])
      sum += d
      peak = Math.max(peak, d)
    }
    histogram[peak]++
    const grey = Math.round((255 * Math.log2(1 + peak)) / 8)
    out.data.fill(grey, i, i + 3)
    out.data[i + 3] = 255
  }
  const pixels = width * height
  return {
    png: PNG.sync.write(out),
    stats: {
      width,
      height,
      mean: sum / (3 * pixels),
      max: histogram.findLastIndex((value) => value > 0),
      changed: pixels - histogram[0],
      atLeastFour: pixels - histogram[0] - histogram[1] - histogram[2] - histogram[3],
    },
  }
}
