import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
export function maps(file) {
  const b = readFileSync(file)
  const array = new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4)
  const count = array.length / 10
  const side = Math.sqrt(count)
  assert.ok(Number.isInteger(side) && array.every(Number.isFinite))
  const range = (a, b) => array.subarray(count * a, count * b)
  const color = range(0, 3)
  return {
    side,
    count,
    color,
    normal: range(3, 6),
    roughness: range(6, 7),
    height: range(7, 8),
    metallic: range(8, 9),
    ao: range(9, 10),
    luma: Float32Array.from(
      { length: count },
      (_, i) => color[3 * i] * 0.2126 + color[3 * i + 1] * 0.7152 + color[3 * i + 2] * 0.0722,
    ),
  }
}
