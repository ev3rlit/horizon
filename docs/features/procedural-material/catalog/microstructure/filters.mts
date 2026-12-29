// Stationary response of a single unit-amplitude band. These coupons have no
// catalog IDs, images or target scores. Scales are expressed in sampling pitches.
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { bakeMaterial, field, surface, type MaterialSampleSet } from '@everlight/rendering/material'
import { energy } from '../../../../../packages/rendering/src/features/material/research-metrics'
import { hash, read } from '../improvement/reference.mjs'
import { distribution, fixed } from '../improvement/structure.mjs'

const [folder, part = '0', count = '1', ...subset] = process.argv.slice(2)
const out = join(folder, 'filters')
mkdirSync(out, { recursive: true })
const width = 1024,
  height = 1024,
  pitch = 0.001
const grid = { width, height, extentM: [width * pitch, height * pitch] as const }
const spectra = (data: Float32Array) => energy(grid as MaterialSampleSet, data)
const shapes = [1.85, 2.45, 3.3, 4.4, 5.9, 7.9, 10.6, 14.2, 19, 25.5, 34, 45.5, 61, 82, 110, 148, 198]
const gains = [0.13, 0.34, 0.53, 0.74, 0.98]
const n = width * height
const key = (spacing: number, gain: number) => ({
  spacing,
  gain,
  seed: 600,
  octaves: 4,
  lacunarity: 2.07,
  basis: 'gradient' as const,
})
for (const [index, filter] of shapes.flatMap((s) => gains.map((g) => key(s, g))).entries()) {
  if (index % +count !== +part || (subset.length && !subset.includes(String(index)))) continue
  const file = join(out, String(index))
  if (existsSync(file + '.json')) {
    const r = read(file + '.json')
    assert.deepEqual(r.filter, filter)
    assert.equal(hash(readFileSync(file + '.bin')), r.windows)
    continue
  }
  const { spacing, ...noise } = filter
  const signal = field.fbm({ size: spacing * pitch, ...noise })
  const material = surface.of({
    color: [0.5, 0.5, 0.5],
    roughness: 0.5,
    relief: field.remap(signal, [-1, 1]),
    depth: 2 * pitch,
  })
  const p = bakeMaterial(material, grid).planes[2]
  const values = new Float32Array(n),
    slopes = new Float32Array(n)
  for (let j = 0; j < n; j++) {
    values[j] = p[4 * j + 3] / pitch - 1
    slopes[j] = Math.hypot(p[4 * j], p[4 * j + 1])
  }
  const points = new Float32Array(3 * 4 * 128 * 128)
  let cursor = 0
  for (const y of [128, 640])
    for (const x of [64, 512])
      for (let row = y; row < y + 128; row++)
        for (let col = x; col < x + 128; col++) {
          const i = row * width + col
          points[cursor++] = values[i]
          points[cursor++] = p[4 * i]
          points[cursor++] = p[4 * i + 1]
        }
  assert.equal(cursor, points.length)
  const detail = {
    index,
    filter,
    luma: spectra(values),
    normal: spectra(slopes),
    range: distribution(slopes, [0.1, 0.5, 0.9]),
    height: distribution(values, [0.05, 0.2, 0.5, 0.95]),
    windows: hash(points),
  }
  assert.ok(detail.range![2]! > 0)
  writeFileSync(file + '.bin', points)
  writeFileSync(file + '.json', JSON.stringify(detail) + '\n')
  console.log(index, spacing, filter.gain, fixed(detail.luma[0]))
}
