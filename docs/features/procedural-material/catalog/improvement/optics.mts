// Independent tests of the ray boundary and graph integration, using fixed analytical controls.
import { bvh } from '../../../../../packages/reference/src/bvh'
import { cross, sub, unit, type Vec } from '../../../../../packages/reference/src/math'
import {
  materialTransferSampler,
  compileMaterialTransfer,
  compileMaterialVisibility,
  type MaterialOccluder,
  type MaterialTile,
} from '@everlight/rendering/material'
import { catalogVariants, openCatalogEntry } from '../../../../../examples/rendering/materials/catalog'
import { targets, extras } from '../design.mjs'
import { writeFileSync } from 'node:fs'
import { readCandidate, lines } from './reference.mjs'
import { fixed } from './structure.mjs'
import assert from 'node:assert/strict'
const root = process.argv[2]
const save = (file: string, x: unknown) =>
  writeFileSync(new URL(file, import.meta.url), JSON.stringify(x, null, 2) + '\n')
const position = (x: number, y: number, z: number): Vec => [x, y, z]
const vertices: Vec[] = []
const triangles: [number, number, number][] = []
for (let i = 0; i <= 8; i++)
  for (let j = 0; j <= 8; j++) {
    const x = (i - 4) / 4,
      y = (j - 4) / 4
    vertices.push(position(x, y, 0.08 * Math.sin(x * 9) * Math.cos(y * 6)))
    if (i && j) {
      const a = i * 9 + j
      triangles.push([a - 10, a - 1, a], [a - 10, a, a - 9])
    }
  }
const reference = bvh(
  triangles.map(([i, j, k], id) => {
    const a = vertices[i],
      b = vertices[j],
      c = vertices[k]
    return { id, a, b, c, material: 0, light: -1, normal: unit(cross(sub(b, a), sub(c, a))) }
  }),
)
const geometry: MaterialOccluder = {
  id: 'fold',
  centerM: [0, 0, 0],
  shape: { kind: 'mesh', positionsM: vertices, triangles },
}
const shadow = compileMaterialVisibility([geometry])
let compared = 0,
  misses = 0,
  max = 0
for (let j = 0; j < 64; j++)
  for (let i = 0; i < 64; i++) {
    const origin = position((i + 0.1) / 27 - 1.2, (j + 0.72) / 27 - 1.2, 1)
    const direction = unit(position(0.13 * Math.sin(j), 0.15 * Math.cos(i), -1))
    const hit = reference.closest({ origin, direction }),
      observed = shadow(origin, direction)
    assert.equal(!!observed, !!hit)
    if (hit && observed) {
      assert.equal(hit.face.id, observed.triangle)
      max = Math.max(max, Math.abs(hit.t - observed.distanceM))
    } else misses++
    compared++
  }
assert.ok(max < 1e-11 && misses > 0 && misses < compared)
const cutouts = []
const selected = new Map(lines('after.jsonl').map((r) => [r.id, r]))
for (const entry of targets.filter((t) => t[8].includes('opening'))) {
  const id = entry[0],
    record = selected.get(id)!
  const { tile, meta } = readCandidate(root, record.stage, id)
  assert.equal(meta.sha256, record.raw, id)
  const { width: w, height: h } = tile
  const hit = compileMaterialVisibility(
    [
      {
        id,
        centerM: [0, 0, 0],
        shape: {
          kind: 'mesh',
          positionsM: [
            [0, 0, 0],
            [1, 0, 0],
            [1, 1, 0],
            [0, 1, 0],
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
  let open = 0,
    closed = 0,
    leak = 0,
    checks = 0
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const blocked = tile.planes[0][4 * (j * w + i) + 3] >= 0.5
      if (blocked) closed++
      else open++
      for (const dx of [0, 0.7, -0.37]) {
        const p = position((i + 0.5) / w - dx, (j + 0.5) / h, 1),
          d = position(dx, 0, -1)
        if (!!hit(p, d, 2) !== blocked || hit(p, d, 0.5)) leak++
        checks++
      }
    }
  assert.equal(leak, 0)
  cutouts.push({ id, checks, open, closed, leak })
}
const wavelengthsNm = Array.from({ length: 23 }, (_, i) => 430 + 10 * i)
const all = []
for (const [, id] of extras)
  for (const variant of catalogVariants(id)) {
    const file = openCatalogEntry(id, variant)
    const spec = file.catalog!.optics!
    const sample = readCandidate(root, 'optics', id + '~' + variant)
    const sampler = materialTransferSampler(spec, sample.tile as MaterialTile)
    let defect = 0,
      remaining = 0,
      paths = 0,
      events = 0,
      totalInternal = 0,
      lowest = 1,
      highest = 0
    const measurements = []
    for (const degrees of [0, 15, 30, 45, 60]) {
      const tangent = Math.tan((degrees * Math.PI) / 180)
      const { paths: rays } = sampler(64 * 128 + 64, {
        wavelengthsNm,
        originM: [-tangent, 0, 1],
        direction: [tangent, 0, -1],
        incident: [1, 1, 1],
      })
      for (const p of rays) {
        const terms = [p.absorbed, p.transmitted, p.reflected, p.scattered, p.remaining]
        assert.ok(terms.every((x) => Number.isFinite(x) && x >= -1e-12))
        defect = Math.max(defect, Math.abs(1 - terms.reduce((a, b) => a + b)))
        remaining = Math.max(remaining, p.remaining)
        paths++
        events += p.events.length
        totalInternal += p.events.filter((e) => e.totalInternal).length
        lowest = Math.min(p.reflected, lowest)
        highest = Math.max(p.reflected, highest)
      }
      measurements.push({
        degrees,
        reflection: rays.map((p) => fixed(p.reflected)),
        transmission: rays.map((p) => fixed(p.transmitted)),
        unresolved: rays.map((p) => fixed(p.remaining)),
      })
    }
    assert.ok(defect < 1e-6)
    const rgb = compileMaterialTransfer(spec)().map((p) => p.reflected)
    const selected = compileMaterialTransfer(spec)({ wavelengthsNm })
      .filter((p) => [430, 550, 650].includes(p.wavelengthNm))
      .reverse()
      .map((p) => p.reflected)
    assert.deepEqual(rgb, selected)
    all.push({
      id,
      variant,
      paths,
      events,
      totalInternal,
      defect,
      remaining,
      lowest,
      highest,
      status: remaining > 0.005 ? 'residual' : 'closed',
      measurements,
    })
  }
assert.equal(all.length, 87)
const report = {
  oracle: { inputTriangles: triangles.length, compared, misses, max },
  cutouts,
  states: all.length,
  wavelengthsNm,
  channels: all.reduce((s, r) => s + r.paths, 0),
  maximumEnergyError: Math.max(...all.map((x) => x.defect)),
  residual: all.filter((x) => x.remaining > 0.005).map((x) => [x.id, x.variant, x.remaining]),
}
console.log(JSON.stringify(report))
save('optics.json', report)
writeFileSync(
  new URL('optical-observations.jsonl', import.meta.url),
  all.map((x) => JSON.stringify(x) + '\n').join(''),
)
