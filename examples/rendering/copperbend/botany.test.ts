import assert from 'node:assert/strict'
import { test } from 'node:test'
import { atlas, packSurface, seedHeads } from './botany'
import { sections, sectionWriter } from './sections'
import { pyramid } from './materials'
import { habit, limbSegments, shootNodes, tubeNodes, tubeStride, twigIndices } from './ramification'

test('Copperbend | the scanned colour, two tangent slopes and coverage share one texel', () => {
  const colour = Uint8ClampedArray.of(10, 110, 210, 91)
  const slope = Uint8ClampedArray.of(34, 201, 252, 255)
  assert.deepEqual(packSurface(colour, slope, 1), Uint8Array.of(91, 34, 201, 91))
  assert.throws(() => packSurface(colour, slope.subarray(0, 3), 1), /Unpaired/)
  assert.throws(() => packSurface(colour, slope, 2), /Unpaired/)
})

test('Copperbend | downsampling leaf tiles keeps the blade half and isolates three reproducible seed heads', () => {
  const w = atlas.lamina
  const original = new Uint8Array(4 * w * w)
  const at = (x: number, y: number) => (y * w + x) * 4
  for (let y = 0; y < w; y++) {
    original.fill(y, at(0, y), at(w / 2, y))
    original.fill(y < 96 ? 21 : 222, at(w / 2, y), at(w, y))
  }
  original.fill(0, at(w / 2, 0), at(w, 0))
  original.fill(90, at(w / 2, 2), at(w, 2))
  const result = seedHeads(original)
  assert.deepEqual(result, seedHeads(original))
  assert.throws(() => seedHeads(original.subarray(4)), /atlas/)
  for (let y = 0; y < w; y++)
    assert.deepEqual(result.subarray(at(0, y), at(w / 2, y)), original.subarray(at(0, y), at(w / 2, y)))
  assert.equal(result[at(96, 0)], 7)
  assert.equal(result[at(96, 1)], 67)
  assert.equal(result[at(191, 63)], 21)
  assert.equal(result[at(96, 64)], 222)
  assert.equal(result[at(191, 127)], 222)
  const areas = new Set<number>()
  for (let tile = 0; tile < 3; tile++) {
    let area = 0
    for (let y = 0; y < 64; y++)
      for (let x = 0; x < 32; x++) {
        const a = result[at(96 + tile * 32 + x, 128 + y) + 3]
        if (x === 0 || y === 0 || x === 31 || y === 63) assert.equal(a, 0)
        area += a / 255
      }
    assert.ok(area > 100 && area < 32 * 64 * 0.7)
    areas.add(Math.round(area))
  }
  assert.equal(areas.size, 3)
  const mips = pyramid(result, w)
  // No seed-head tint may bleed into the final complete leaf mip.
  const last = mips[3]
  for (let x = 12; x < 24; x++) assert.equal(last[4 * (15 * 24 + x)], 222)
})

test('Copperbend | a wood triangle cannot interpolate straight across the UV seam', () => {
  const indices = twigIndices()
  const perLimb = indices.length / ((habit.whorls * habit.limbs) / sections('twigs'))
  for (let start = 0; start < indices.length; start += perLimb) {
    const wood = indices.subarray(start, start + 6 * limbSegments * habit.tubeSides)
    const first = shootNodes * (start / perLimb)
    assert.equal(wood[0], first)
    assert.equal(Math.max(...wood), first + tubeNodes - 1)
    for (let i = 0; i < wood.length; i += 3) {
      const [a, b, c] = Array.from(wood.subarray(i, i + 3), (v) => (v - first) % tubeStride)
      assert.equal(Math.max(a, b, c) - Math.min(a, b, c), 1)
    }
  }
})
test('Copperbend | repeated sections keep the packed root and scale a partial update at the same offset', () => {
  for (const layer of ['buds', 'twigs', 'flowers', 'blades', 'crowns'] as const) {
    const n = sections(layer)
    const words = layer === 'blades' || layer === 'flowers' ? 4 : 2
    const memory = new Uint32Array(words * 4 * n)
    const source = Uint32Array.from({ length: words * 4 }, (_, i) => 0x80000000 + i)
    const writer = sectionWriter(
      {
        generation: () => 1,
        afterSubmit: (cb) => cb(),
        writeBuffer: (_, offset, bytes) => {
          memory.set(new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4), offset / 4)
        },
      },
      layer,
      words,
    )
    writer.writeBuffer('test', 0, source)
    source.fill(12, words, words * 3)
    writer.writeBuffer('test', words * 4, source.subarray(words, words * 3))
    for (let i = 0; i < memory.length; i++)
      assert.equal(memory[i], source[Math.floor(i / (words * n)) * words + (i % words)])
  }
})
