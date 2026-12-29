/** Paired ablation on the same physical grid and on a four-period coupon.
 * Every location and footprint is fixed before reading either surface. */
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { bakeMaterial, materialPrimitives, materialSource } from '@everlight/rendering/material'
import { catalogEntry } from '../../../../examples/rendering/materials/catalog/entries'
import { phDefinitions } from '../../../../examples/rendering/materials/catalog/art'
import { dimensionsOf } from '../../../../examples/rendering/materials/catalog/art-dimensions'
const size = 24
const coarse = readFileSync(new URL('development-observations.jsonl', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .map((line) => JSON.parse(line))
for (const { id, removed } of coarse) {
  if (removed !== 0) continue
  const entry = catalogEntry(id)
  const extentM = entry.extentM!
  const library = materialSource({ functions: materialPrimitives, definitions: phDefinitions(entry) })
  function resolve(controls: Record<string, number>) {
    const result = library.resolve({
      id: 'dev',
      body: {
        version: 1,
        compose: [{ use: entry.use, options: { as: 'material', seed: 7, ...controls } }],
      },
      out: { ref: 'material', port: 'value' },
    })
    if (!result.ok) throw Error(id + JSON.stringify(result.error))
    return result.value.surface
  }
  const normal = resolve({}),
    off = resolve({ strength: 0 })
  const { detailM } = dimensionsOf(entry)
  const density = 6 / detailM
  const [width, height] = extentM.map((span) =>
    Math.min(8192, Math.max(size, Math.ceil(span * density))),
  )
  const compare = (grid: Parameters<typeof bakeMaterial>[1]) => {
    const a = bakeMaterial(normal, grid),
      b = bakeMaterial(off, grid)
    const differences = a.planes.map((plane, i) => {
      const delta = plane.reduce((sum, x, j) => sum + Math.abs(x - b.planes[i][j]), 0) / plane.length
      assert.ok(Number.isFinite(delta))
      return Number(delta.toPrecision(6))
    })
    return differences
  }
  const regions = [
    [0.25, 0.25],
    [0.5, 0.5],
    [0.75, 0.75],
  ].map(([u, v]) =>
    compare({
      width,
      height,
      extentM,
      region: {
        x: Math.round((width - size) * u),
        y: Math.round((height - size) * v),
        width: size,
        height: size,
      },
    }),
  )
  const span = Math.min(...extentM, detailM * 4)
  const coupon = compare({ width: size, height: size, extentM: [span, span] })
  console.log(JSON.stringify({ id, width, height, regions, span, coupon }))
}
