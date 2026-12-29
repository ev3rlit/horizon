// Match a height range and an angular quantile with two independent spectral bands.
// This is a closed-form parameter estimate, not an iterative search over material IDs.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { writeFileSync, mkdirSync } from 'node:fs'
import {
  materialSource,
  materialPrimitives,
  bakeMaterial,
  type MaterialTile,
} from '@everlight/rendering/material'
import {
  catalogEntries,
  openCatalogEntry,
} from '../../../../../examples/rendering/materials/catalog/index'
import { heightBand } from '../../../../../examples/rendering/materials/catalog/art'
import { read, readCandidate, lines } from './reference.mjs'
import { distribution, fixed } from './structure.mjs'
const [root, part, count, ...selected] = process.argv.slice(2)
const original = new Map(lines('../normal-observations.jsonl').map((x) => [x.id, x.angleDeg[2]]))
const library = materialSource({ functions: materialPrimitives, definitions: [] })
const out = join(root, 'solve')
mkdirSync(out, { recursive: true })
function coefficients(a: MaterialTile, b: MaterialTile, depth: number[] | null, angle: number) {
  const t = Math.tan((angle * Math.PI) / 180)
  const field = (tile: MaterialTile) => {
    const [, , g, d] = tile.planes
    const x = [],
      y = [],
      h = [],
      lengths = []
    for (let i = 0; i < g.length; i += 4)
      if (a.planes[0][i + 3] > 0) {
        x.push(g[i])
        y.push(g[i + 1])
        h.push(g[i + 3] - 0.5 * d[i + 3])
        lengths.push(Math.hypot(g[i], g[i + 1]))
      }
    const [lo, hi] = distribution(h, [0.05, 0.95]) ?? [0, 0]
    const slope = distribution(lengths)?.[2] ?? 0
    assert.ok(lo !== null && hi !== null)
    return { x, y, h, span: hi - lo, slope }
  }
  const u = field(a),
    v = field(b)
  assert.ok(u.h.length > 0 && u.slope > 0, 'unobservable base slopes')
  // Split energy between coarse and fine bands, retaining a measurable share of the authored motif.
  const r = u.span / u.slope,
    w = v.span / Math.max(v.slope, 1e-9)
  const ratio = depth ? (depth[2] - depth[0]) / Math.max(1e-7, t) : r
  const fraction =
    depth && v.slope > 1e-8 && Math.abs(w - r) > 1e-8
      ? Math.min(1, Math.max(0.065, (ratio ** 2 - w ** 2) / (r ** 2 - w ** 2)))
      : 1
  const first = Math.sqrt(fraction) / u.slope,
    second = fraction === 1 ? 0 : Math.sqrt(1 - fraction) / v.slope
  const magnitudes = u.x.map((x, i) =>
    Math.hypot(first * x + second * v.x[i], first * u.y[i] + second * v.y[i]),
  )
  const referenceSlope = distribution(magnitudes)?.[2]
  assert.ok(referenceSlope && referenceSlope > 0)
  const normalization = t / referenceSlope
  const gain = fixed(Math.min(1000, first * normalization))
  const amplitudeM = fixed(Math.min(1000, second * normalization))
  assert.ok(gain !== null && amplitudeM !== null)
  const combined = u.h.map((h, i) => gain * h + amplitudeM * v.h[i])
  const predicted = distribution(combined, [0.05, 0.5, 0.95])
  assert.ok(predicted && predicted[1] != null)
  const datumM = depth ? fixed(depth[1] - predicted[1]) : 0
  assert.ok([gain, amplitudeM, datumM].every(Number.isFinite))
  return { gain, amplitudeM, datumM }
}
let ready = 0
for (const [i, entry] of catalogEntries.entries()) {
  const { id, extentM } = entry
  if (
    i % Number(count) !== Number(part) ||
    !entry.family.startsWith('F') ||
    (selected.length && !selected.includes(id))
  )
    continue
  assert.ok(extentM)
  const current = readCandidate(root, 'structure', id)
  const goal = read(join(root, 'score', 'A', id + '.json')).reference
  const file = openCatalogEntry(id)
  const defaults = file.definitions!.at(-1)!.inputs
  assert.ok('default' in defaults.seed && typeof defaults.seed.default === 'number')
  assert.ok('default' in defaults.direction && typeof defaults.direction.default === 'number')
  const body = heightBand(entry, defaults.seed.default, defaults.direction.default)
  const solved = library.resolve({
    id: 'calibration',
    body: {
      version: 1,
      compose: [
        ...body,
        {
          use: 'surface@1',
          options: {
            as: 'band',
            color: [0.5, 0.5, 0.5],
            roughness: 0.5,
            depthM: 2,
            relief: { ref: 'frequency', port: 'value' },
          },
        },
      ],
    },
    out: { ref: 'band', port: 'value' },
  })
  if (!solved.ok) throw Error(JSON.stringify(solved.error))
  const wave = bakeMaterial(solved.value.surface, { width: 128, height: 128, extentM })
  const angle = goal.angleDeg?.[2] ?? original.get(id)
  const adjustment = coefficients(current.tile, wave, goal.heightM, angle)
  writeFileSync(
    join(out, id + '.json'),
    JSON.stringify({ id, adjustment, key: current.meta.key, angle }) + '\n',
  )
  if (++ready % 30 === 0) console.log(ready, id)
}
console.log({ ready })
