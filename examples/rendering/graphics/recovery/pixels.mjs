import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'

export const unpack = (s) => JSON.parse(gunzipSync(Buffer.from(s, 'base64')))

export function plane(p, width, height, channels) {
  assert.deepEqual([p.width, p.height, p.channels], [width, height, channels])
  const bytes = Buffer.from(p.floats, 'base64')
  assert.equal(bytes.length, width * height * channels * 4)
  const data = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4)
  assert(data.every(Number.isFinite))
  return data
}
export function srgb(v) {
  return v > 0.0031308 ? 1.055 * v ** (1 / 2.4) - 0.055 : 12.92 * v
}
export function rgb(bytes, width, height) {
  const rgba = Buffer.from(bytes, 'base64')
  assert.equal(rgba.length, width * height * 4)
  const out = Buffer.alloc(width * height * 3)
  for (let j = 0, i = 0; i < rgba.length; i += 4) {
    assert.equal(rgba[i + 3], 255)
    out[j++] = rgba[i]
    out[j++] = rgba[i + 1]
    out[j++] = rgba[i + 2]
  }
  return out
}
export function within(actual, want, epsilon, description) {
  assert(
    Number.isFinite(actual) && Math.abs(actual - want) <= epsilon,
    description + ' measured ' + actual + ' expected ' + want,
  )
}
