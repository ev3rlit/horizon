import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { farSurface } from '@everlight/rendering/features'
import { area, batch } from './ribbons'
import { potential, seedbed } from './germination'
import { sequence, bands } from './planting'
import { extent } from './land'

test('the seedbed bounds both shader routes, including float products near wraparound', () => {
  const smooth = (x: number) => {
    x = Math.min(1, Math.max(0, x))
    return x * x * (3 - 2 * x)
  }
  const seed = sequence(1733)
  const f = Math.fround
  const fract = (x: number) => x - Math.floor(x)
  let dropped = 0
  for (let i = 0; i < 120000; i++) {
    const a = f(i % 12 === 0 ? 15 / 21.157 : seed())
    const b = f(i % 13 === 0 ? 88 / 342.51 : seed())
    const light = seed(),
      dry = seed(),
      cover = seed()
    if (potential(a, b, light, dry, cover)) continue
    const vitality = fract(f(b * f(342.51)))
    const young = fract(f(a * f(21.157)))
    const wet =
      (1 - smooth((dry + 0.28 * ((i % 2 ? seed() : 0) - 0.5) - 0.13) / 0.3)) * (0.26 + 0.74 * light)
    const shelter = smooth((cover - 0.095) / 0.665)
    const grove = i % 2 ? smooth((seed() - 0.22) / 0.49) : 1
    assert.ok(vitality > wet * 0.78 + 0.006 && young > 0.51 * shelter * grove)
    dropped++
  }
  // Exercise both outcomes with a reproducible mix of ordinary and
  // deliberately ambiguous candidates around integer boundaries.
  assert.equal(dropped, 56432)
})
test('the surviving caster prefix keeps exact signed roots, original order and seeds across eviction', () => {
  const data = new Uint16Array(extent * extent * 4)
  const raster = new Float16Array(data.buffer)
  for (let i = 0; i < raster.length; i += 4) {
    raster[i + 1] = 1
    raster[i + 2] = 1
  }
  const compact = seedbed(
    { height: () => 0, shadeAtEye: () => 0, trees: new Float32Array(), data },
    bands[2].step,
  )
  const cells = new Float32Array([-16, -16, 0, 0, 2880, -2896, 0, 0, 0, 16, 0, 0])
  const { data: kept, cast } = compact(cells, 2 * area)
  const expected: number[] = []
  for (let i = 0; i < cells.length; i += 4) {
    for (let j = 0; j < area; j++) {
      const x = cells[i] + (j % batch),
        z = cells[i + 1] + Math.floor(j / batch)
      const a = farSurface.white(x, z, 419),
        b = farSurface.white(x, z, 1897)
      if (potential(a, b, 1.036, 0.964, 0.036)) expected.push(x, z, a, b)
    }
    if (i === 4) assert.equal(cast, expected.length / 4)
  }
  assert.deepEqual(kept, new Float32Array(expected))
  assert.ok(kept.length < area && cast > 0)
  for (let i = 0; i < 300; i++) compact(new Float32Array([i * batch, 123 * batch, 0, 0]), area)
  assert.deepEqual(compact(cells, 2 * area), { data: kept, cast })
  const far = compact(new Float32Array([160000, -96000, 0, 0]), area)
  assert.equal(far.cast, area)
})
