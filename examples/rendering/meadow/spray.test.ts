import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { herbarium } from './herbarium'
import { meadow } from './planting'
import {
  apron,
  bladesIn,
  grassyIslands,
  clumpTemplate,
  perClump,
  sprayOffset,
  sprayRows,
  tillerIntervals,
} from './tillers'

// Geometry is recorded by the same calls that paint the atlas. The unit
// test only needs their coordinates, not a platform-specific canvas raster.
function recorder() {
  const ctx = new Proxy(
    { createLinearGradient: () => ({ addColorStop() {} }) },
    {
      get(target, key) {
        return Reflect.get(target, key) ?? (() => {})
      },
    },
  )
  return { getContext: () => ctx } as unknown as HTMLCanvasElement
}

test('the six mixed islands keep their grass, stems, umbels, pinnae and litter inside the strip budget', () => {
  const { patterns } = herbarium(meadow.seed, recorder())
  assert.equal(patterns.length, clumpTemplate * 12)
  assert.ok(patterns.every(Number.isFinite))
  const knots = tillerIntervals + 1
  assert.equal(knots, 16)
  assert.equal(sprayRows, (perClump - apron) * knots)
  for (let id = 0; id < 16; id++) {
    for (let i = 0; i < perClump; i++) {
      const at = 12 * (id * perClump + i)
      assert.equal(patterns[at + 6] > 0, i < bladesIn(id))
    }
    if (id < grassyIslands) continue
    const start = sprayOffset + (id - grassyIslands) * sprayRows
    const tally = [0, 0, 0, 0]
    const roots = new Set<string>()
    const leaves = new Set<string>()
    const coordinate = (at: number) => patterns.subarray(at, at + 3).join()
    for (let i = 0; i < sprayRows; i += knots) {
      const strip = 12 * (start + i)
      if (patterns[strip + 3] === 0) {
        assert.ok(patterns.subarray(strip, strip + knots * 12).every((v) => v === 0))
        continue
      }
      const woody = patterns[strip + 3] === 8
      for (let j = 0; j < knots; j++) {
        const k = strip + j * 12
        const tag = patterns[k + 3]
        assert.ok(tag >= 8 && tag <= 11)
        assert.equal(tag === 8, woody)
        if (woody) {
          roots.add(coordinate(k))
          if (j === 0) tally[0]++
          continue
        }
        if (j % 4 === 0 || j % 4 === 3) {
          for (const width of patterns.subarray(k + 4, k + 7)) assert.equal(Math.abs(width), 0)
        }
        if (j % 4 === 0 && patterns[k + 7] === 0) {
          leaves.add(coordinate(k))
          tally[tag - 8]++
        }
      }
    }
    if (id !== 15) for (const key of leaves) assert.ok(roots.has(key))
    if (id < 12) assert.deepEqual(tally, [20, 130, 0, 360])
    else if (id < 14) assert.deepEqual(tally, [60, 410, 0, 0])
    else if (id === 14) assert.deepEqual(tally, [44, 0, 418, 0])
    else assert.deepEqual(tally, [0, 63, 0, 0])
  }
})
