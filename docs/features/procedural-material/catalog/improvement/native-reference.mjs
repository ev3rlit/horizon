// Decode in linear space and match texel footprints on the measured plane.
// The H+1 case is the integral of the two overlapping piecewise-constant rows.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { lossless, unpack } from './native-source.mjs'
import { grids } from './registration.mjs'
import { hash } from './reference.mjs'
const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const lut = Float32Array.from({ length: 256 }, (_, i) => linear(i / 255))

export function alignRows(width, height, sourceRows, channels, read) {
  assert.ok(sourceRows === height || sourceRows === height + 1, 'unregistered channel')
  const stride = width * channels
  const result = new Float32Array(stride * height)
  if (height === sourceRows) for (let i = 0; i < result.length; i++) result[i] = read(i)
  else
    for (let y = 0; y < height; y++) {
      const f = (y + 1) / (height + 1)
      for (let i = y * stride; i < (y + 1) * stride; i++)
        result[i] = read(i) * (1 - f) + read(i + stride) * f
    }
  return result
}

export function readNativeReference(root, input, basis) {
  const { id, binding, extentM, colorKey } = input
  const { width, height, lossless: pin } = basis
  assert.equal(basis.id, id)
  assert.deepEqual(basis.extentM, extentM)
  const n = width * height
  const layout = grids(root, input)
  for (const [x, y] of Object.values(layout))
    assert.ok(x === width && (y === height || y === height + 1), id)
  const jpeg = (key, rgb = false) => {
    const raw = unpack(root, input, key)
    const rows = layout[key + '.jpg'][1]
    assert.equal(raw.length, 3 * width * rows)
    return rgb
      ? alignRows(width, height, rows, 3, (i) => lut[raw[i]])
      : alignRows(width, height, rows, 1, (i) => (raw[3 * i] + raw[3 * i + 1] + raw[3 * i + 2]) / 765)
  }
  const color = jpeg(colorKey, true),
    roughness = jpeg('Rough')
  const ao = input.pins.AO ? jpeg('AO') : undefined
  const metallic = input.pins.Metal ? jpeg('Metal') : new Float32Array(n)
  if (!input.pins.Metal) assert.equal(binding.metal, 0)
  const frame = lossless(root, id)
  assert.deepEqual([frame.width, frame.height, frame.sha256], [width, height, pin])
  let alpha
  if (binding.mask) {
    const m = lossless(root, id, 'Mask')
    assert.deepEqual([m.width, m.height, m.sha256], [width, height, basis.maskSha256])
    alpha = new Float32Array(n)
    for (let i = 0; i < n; i++) alpha[i] = m.data[4 * i] / m.peak
  }
  const normal = new Float32Array(3 * n)
  let negativeZ = 0
  for (let i = 0; i < n; i++) {
    const k = 4 * i,
      j = 3 * i
    const x = 2 * frame.data[k] - frame.peak,
      y = 2 * frame.data[k + 1] - frame.peak,
      z = 2 * frame.data[k + 2] - frame.peak
    const length = Math.sqrt(x * x + y * y + z * z)
    if (!length) throw Error('zero normal ' + id)
    if (z < 0 && (!alpha || Math.round(alpha[i] * 255) > 0)) negativeZ++
    normal[j] = x / length
    normal[j + 1] = y / length
    normal[j + 2] = z / length
  }
  assert.equal(negativeZ, basis.profile.negativeZ)
  let heightM, resolutionM
  if (input.physical) {
    const bytes = readFileSync(join(root, 'reference', id, 'height.png'))
    assert.equal(hash(bytes), input.pins.heightPng[0])
    const h = PNG.sync.read(bytes, { skipRescale: true })
    assert.deepEqual([h.width, h.height], layout['height.png'])
    const { zero, scaleM, encoding } = binding.height,
      peak = 2 ** h.depth - 1
    const level = (x) => (encoding === 'sRGB' ? linear(x / peak) : x / peak)
    const depth = (k) =>
      scaleM *
      (0.2126 * level(h.data[k]) + 0.7152 * level(h.data[k + 1]) + 0.0722 * level(h.data[k + 2]) - zero)
    heightM = alignRows(width, height, h.height, 1, (i) => depth(4 * i))
    resolutionM = (scaleM * (encoding === 'sRGB' ? 2.4 / 1.055 : 1)) / peak
  }
  const set = { width, height, extentM, color, roughness, metallic, heightM, resolutionM, normal }
  return { set, alpha, ao, layout, negativeZ }
}
