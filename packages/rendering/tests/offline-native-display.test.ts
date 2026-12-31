import assert from 'node:assert/strict'
import { test } from 'node:test'
import { displayFilm, nativeScatter } from '../src/offline/film/display'

// Evaluate the nine integer taps directly, without row caching or separability.
function reference(
  width: number,
  height: number,
  source: Float64Array,
  amount: number,
  spread: number,
  levels: number,
) {
  let rgb = source
  for (let i = 0; i < levels; i++) {
    const distance = 2 ** i
    const next = new Float64Array(rgb.length)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++)
        for (let c = 0; c < 3; c++) {
          let sum = 0
          for (let dy = -1; dy <= 1; dy++)
            for (let dx = -1; dx <= 1; dx++) {
              const u = Math.min(width - 1, Math.max(0, x + distance * dx))
              const v = Math.min(height - 1, Math.max(0, y + distance * dy))
              sum += rgb[3 * (v * width + u) + c] * (2 - Math.abs(dx)) * (2 - Math.abs(dy))
            }
          const k = 3 * (y * width + x) + c
          next[k] = rgb[k] * (1 - spread) + (spread * sum) / 16
        }
    rgb = next
  }
  return rgb.map((v, k) => amount * v + (1 - amount) * source[k])
}

test('native tent matches the direct display shader taps for clamped odd grids and all eight radii', () => {
  for (const [width, height] of [
    [1, 1],
    [1, 13],
    [23, 1],
    [17, 29],
    [13, 271],
  ]) {
    const data = Float64Array.from({ length: width * height * 3 }, (_, i) => ((i * 97) % 131) / 7)
    const original = data.slice()
    for (const [amount, spread, levels] of [
      [0.105, 0.81, 6],
      [0.71, 0.36, 8],
      [1, 1, 2],
    ]) {
      const expected = reference(width, height, data, amount, spread, levels)
      const actual = nativeScatter({ width, height, data }, amount, spread, levels)
      assert(actual.every((v, k) => Math.abs(v - expected[k]) < 1e-11))
    }
    assert.deepEqual(data, original)
  }
})

test('dilated bloom preserves constant luminance and an interior impulse before the display curve', () => {
  const width = 21,
    height = 21
  const data = new Float64Array(width * height * 3)
  for (let i = 0; i < data.length; i += 3) data[i + 1] = 0.375
  data[(10 * width + 10) * 3] = 8
  const out = nativeScatter({ width, height, data }, 0.5, 0.8, 3)
  let energy = 0
  for (let i = 0; i < data.length; i += 3) {
    energy += out[i]
    assert.equal(out[i + 1], 0.375)
    assert.equal(out[i + 2], 0)
  }
  assert(Math.abs(energy - 8) < 1e-11)
})

const encode = (v: number) =>
  Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055))

test('FHD exposure and two native radii produce the exact separable impulse profile at the sensor grid', () => {
  const width = 1920,
    height = 1080
  const radiance = new Float32Array(width * height * 3)
  const centre = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 3
  for (let k = 1; k < radiance.length; k += 3) radiance[k] = 0.5
  radiance[centre] = 2
  radiance[2] = 2
  const out = displayFilm({ width, height, radiance }, 0.5, {
    curve: 'linear',
    bloom: 1,
    spread: 1,
    levels: 2,
  })
  // [1,2,1] at spacing 1 convolved with [1,2,1] at spacing 2.
  const weights = [0, 1, 2, 3, 4, 3, 2, 1, 0]
  for (let y = -4; y <= 4; y++)
    for (let x = -4; x <= 4; x++) {
      const k = centre + 3 * (y * width + x)
      assert.equal(out[k], encode((weights[x + 4] * weights[y + 4]) / 256))
      assert.equal(out[k + 1], encode(0.25))
      assert.equal(out[k + 2], 0)
    }
  assert.equal(out[2], encode(81 / 256), 'clamped corner')
  assert.equal(radiance[centre], 2)
  assert.equal(radiance[centre - 3], 0)
  const portrait = displayFilm({ width: height, height: width, radiance }, 0.5, {
    curve: 'linear',
    bloom: 1,
    spread: 0,
  })
  assert.equal(portrait[centre], 255)
  assert.equal(portrait[centre - 3], 0)
})

test('reduced isolated fixtures retain the original 13-tap pyramid', () => {
  const radiance = new Float64Array(45)
  radiance[21] = 1
  const rgb = displayFilm({ width: 5, height: 3, radiance }, 1, {
    bloom: 1,
    spread: 1,
    levels: 2,
    curve: 'linear',
  })
  assert(rgb.every((v, i) => v === (i % 3 === 0 ? 34 : 0)))
})
