// A package fingerprint can change without changing every coarse filtered sample.
// Test seed 7 -> 31 on full 12 and 128 grids. Finer tests are fixed spatial probes.
import { strict as assert } from 'node:assert'
import { writeFileSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { bakeMaterial, createMaterialGraph, type Surface } from '@everlight/rendering/material'
import { catalogHost, openCatalogEntry } from '../../../../../examples/rendering/materials/catalog/index'
import { lines, hash } from './reference.mjs'
const tests = lines('restart-observations.jsonl').filter((x) => x.before === x.after)
const extra = new Set(lines('optical-observations.jsonl').map((r) => r.id + '/' + r.variant))
const windows = [
  [0.15, 0.2],
  [0.3, 0.77],
  [0.45, 0.4],
  [0.54, 0.6],
  [0.69, 0.24],
  [0.87, 0.71],
]
type Check = {
  size: number
  side: number
  total: number
  changed: number
  peak: number[]
  raw: string[]
}
const rows: { id: string; variant: string; extentM: readonly [number, number]; checks: Check[] }[] = []
for (const { id, variant, before, after } of tests) {
  assert.ok(extra.has(id + '/' + variant))
  const source = openCatalogEntry(id, variant)
  const session = createMaterialGraph({ ...catalogHost, source })
  const base = session.read()
  const extentM = base.catalog!.extentM!
  const high = session.apply({ op: 'set', as: 'material', input: 'seed', value: 31 }, base.digest)
  assert.ok(high.ok && high.value.valid)
  const plans = [base.plan!.surface, session.read().plan!.surface]
  const checks = []
  for (const size of [12, 128, 1024, 8192]) {
    const side = size <= 128 ? size : 16
    const regions =
      size <= 128
        ? [{ x: 0, y: 0, width: size, height: size }]
        : windows.map(([x, y]) => ({
            x: Math.floor(size * x) - 8,
            y: Math.floor(size * y) - 8,
            width: side,
            height: side,
          }))
    const digests = plans.map(() => createHash('sha256'))
    let changed = 0,
      total = 0
    const peak = [0, 0, 0, 0]
    for (const region of regions) {
      const [a, b] = plans.map((surface: Surface, i) => {
        const sample = bakeMaterial(surface, { extentM, width: size, height: size, region })
        for (const plane of sample.planes) digests[i].update(plane)
        return sample
      })
      for (let k = 0; k < side * side; k++) {
        let visible = false
        for (let j = 0; j < 4; j++)
          for (let c = 0; c < 4; c++) {
            const d = Math.abs(a.planes[j][4 * k + c] - b.planes[j][4 * k + c])
            assert.ok(Number.isFinite(d))
            peak[j] = Math.max(d, peak[j])
            if (d) visible = true
          }
        total++
        if (visible) changed++
      }
    }
    const raw = digests.map((x) => x.digest('hex'))
    if (size === 12) assert.deepEqual(raw, [before, after])
    checks.push({ size, side, total, changed, peak, raw })
  }
  rows.push({ id, variant, extentM, checks })
  console.log(
    id,
    variant,
    checks.map((x) => x.changed),
  )
}
const report = {
  scope:
    'Seed 7 -> 31 on all states unchanged at 12x12. Full 128; six 16x16 windows at 1024 and 8192. One sample per pixel. Any different float on a stored plane counts. No optical rendering.',
  windows,
  counts: [12, 128, 1024, 8192].map((size, i) => ({
    size,
    sensitive: rows.filter((r) => r.checks[i].changed > 0).length,
    total: rows.length,
  })),
  rows,
}
const out = new URL('seed-footprint.json', import.meta.url)
const data = JSON.stringify(report, null, 2) + '\n'
if (process.argv.includes('--verify')) assert.equal(hash(readFileSync(out)), hash(data))
else writeFileSync(out, data)
console.log(report.counts)
