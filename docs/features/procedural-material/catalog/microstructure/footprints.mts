// Transfer of one stationary unit band across sampling footprints. No
// candidate material, grade or image is used to construct this dictionary.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { bakeMaterial, field, surface } from '@everlight/rendering/material'
import { hash, read } from '../improvement/reference.mjs'
import { distribution } from '../improvement/structure.mjs'
import { points } from './fit.mjs'

const [work] = process.argv.slice(2)
const dir = join(work, 'footprints')
mkdirSync(dir, { recursive: true })
const pitch = 0.001
const n = 128
for (let index = 0; index < 85; index++) {
  const path = join(work, 'filters', index + '')
  const kernel = read(path + '.json')
  const full = points(path + '.bin', kernel.windows)
  const { spacing, ...noise } = kernel.filter
  const specimen = surface.of({
    color: [0.5, 0.5, 0.5],
    roughness: 0.5,
    depth: 2 * pitch,
    relief: field.remap(field.fbm({ size: spacing * pitch, ...noise }), [-1, 1]),
  })
  const slopes = Array.from({ length: full.length / 3 }, (_, i) =>
    Math.hypot(full[3 * i + 1], full[3 * i + 2]),
  )
  const ranges = []
  // Geometric sequence, so interpolate for non-square grids; never rescale an asset.
  for (const ratio of [2, 2.83, 4, 5.66, 8, 11.31, 16, 22.63]) {
    const side = pitch * ratio * n
    const raw = bakeMaterial(specimen, { width: n, height: n, extentM: [side, side] }).planes[2]
    const tilt = [],
      height = []
    const subset = new Float32Array(3 * n * n)
    for (let k = 0; k < n * n; k++) {
      subset[3 * k] = raw[4 * k + 3] / pitch - 1
      subset[3 * k + 1] = raw[4 * k]
      subset[3 * k + 2] = raw[4 * k + 1]
      tilt.push(Math.hypot(raw[4 * k], raw[4 * k + 1]))
      height.push(subset[3 * k])
    }
    if (ratio === 8) {
      const file = join(dir, index + '.bin')
      if (existsSync(file)) points(file, hash(subset))
      else writeFileSync(file, subset)
    }
    ranges.push({
      ratio,
      angles: distribution(tilt, [0.1, 0.5, 0.9]),
      height: distribution(height, [0.05, 0.2, 0.5, 0.95]),
      windows: hash(subset),
    })
  }
  const data = {
    index,
    filter: kernel.filter,
    windows: kernel.windows,
    angles: distribution(slopes, [0.1, 0.5, 0.9]),
    ranges,
  }
  const out = join(dir, index + '.json')
  if (existsSync(out)) assert.deepEqual(read(out), data)
  else writeFileSync(out, JSON.stringify(data) + '\n')
}
console.log('85 kernels, 8 footprints')
