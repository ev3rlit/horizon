// Match the actual authoring mask on its own physical grid. A directional
// ray's origin is back-projected from each visible texel. There is no silhouette
// substitution for an absent source mask.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
import { compileMaterialVisibility } from '@everlight/rendering/material'
import { lossless } from './native-source.mjs'
import { hash, lines, read } from './reference.mjs'
const root = process.argv[2]
const items = lines('native-source.jsonl')
const rows = []
const above = (v: number) => v >= 0.5
const rate = (closed: number, n: number) => +(1 - closed / n).toFixed(8)
for (const id of [
  'hessian_230',
  'hessian_380',
  'rough_linen',
  'metal_grate_rusty',
  'rusty_metal_grid',
]) {
  const grid = items.find((r) => r.id === id)
  const { width, height, extentM } = grid
  const count = width * height
  const [w, h] = extentM
  let reference = null
  if (grid.mask) {
    const mask = lossless(root, id, 'Mask')
    assert.deepEqual([mask.sha256, mask.width, mask.height], [grid.maskSha256, width, height])
    let covered = 0,
      sum = 0
    for (let i = 0; i < count; i++) {
      const value = mask.data[4 * i] / mask.peak
      assert.equal(mask.data[4 * i], mask.data[4 * i + 1])
      assert.equal(mask.data[4 * i], mask.data[4 * i + 2])
      if (above(value)) covered++
      sum += value
    }
    reference = { open: rate(covered, count), mean: rate(sum, count) }
  }
  const trials = []
  for (const side of ['before', 'after']) {
    const path = join(root, 'native', side, id)
    const data = readFileSync(path + '.bin')
    const meta = read(path + '.json')
    assert.equal(hash(data), meta.sha256)
    assert.deepEqual([meta.width, meta.height, meta.extentM], [width, height, extentM])
    const planes = Array.from(
      { length: 4 },
      (_, i) => new Float32Array(data.buffer, data.byteOffset + count * 16 * i, 4 * count),
    )
    const tile = { x: 0, y: 0, width, height, planes }
    const hit = compileMaterialVisibility(
      [
        {
          id,
          centerM: [0, 0, 0],
          shape: {
            kind: 'mesh',
            positionsM: [
              [0, 0, 0],
              [w, 0, 0],
              [w, h, 0],
              [0, h, 0],
            ],
            triangles: [
              [0, 1, 2],
              [0, 2, 3],
            ],
          },
          cutout: {
            input: 'coverage',
            uv: [
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 1],
            ],
            cutoff: 0.5,
          },
        },
      ],
      { coverage: tile },
    )
    const rays = [0, 0.7, -0.37].map((dx) => ({ dx, leak: 0, blocked: 0 }))
    let closed = 0,
      sum = 0
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const alpha = planes[0][4 * (y * width + x) + 3]
        const blocked = above(alpha)
        closed += Number(blocked)
        sum += alpha
        const i = ((x + 0.5) * w) / width,
          j = ((y + 0.5) * h) / height
        for (const ray of rays) {
          const shade = !!hit([i - ray.dx, j, 1], [ray.dx, 0, -1], 2)
          ray.leak += Number(blocked !== shade)
          ray.blocked += Number(shade)
        }
      }
    const open = rate(closed, count)
    const delta = reference ? Math.abs(reference.open - open) : null
    trials.push({
      side,
      key: meta.key,
      raw: meta.sha256,
      open,
      mean: rate(sum, count),
      delta: delta == null ? null : +delta.toFixed(8),
      areaStatus: delta == null ? 'incomplete' : delta <= 0.03 ? 'pass' : 'fail',
      rays: rays.map(({ dx, blocked, leak }) => ({
        dx,
        samples: count,
        open: rate(blocked, count),
        leak,
      })),
    })
  }
  const record = { id, width, height, extentM, reference, trials }
  console.log(
    id,
    reference,
    trials.map((r) => [r.open, r.areaStatus, r.rays.map((ray) => ray.leak)]),
  )
  rows.push(record)
}
writeFileSync(
  new URL('openings.json', import.meta.url),
  JSON.stringify(
    {
      cutoff: 0.5,
      tolerance: 0.03,
      note: 'The ray check is against the generated silhouette. Reference area alone cannot establish edge correspondence.',
      rows,
    },
    null,
    2,
  ) + '\n',
)
