// Additional development controls, never the reserved validation or blind-evaluation seeds.
import { writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { materialPrimitives, materialSource, bakeMaterial } from '@everlight/rendering/material'
import {
  catalogEntries,
  openCatalogEntry,
} from '../../../../../examples/rendering/materials/catalog/index'
import { read, readReference, hash } from './reference.mjs'
import { rows } from '../audit.mjs'
import { tileValues, observe } from './observations.mts'
const [root, part, n, ...filter] = process.argv.slice(2)
const path = join(root, 'seeds')
mkdirSync(path, { recursive: true })
const originals = new Map(rows.map((row) => [row.asset_id, row]))
let count = 0
for (const [i, e] of catalogEntries.entries()) {
  if (
    !e.family.startsWith('F') ||
    i % Number(n) !== Number(part) ||
    (filter.length && !filter.includes(e.id))
  )
    continue
  const id = e.id,
    file = openCatalogEntry(id),
    key = hash(JSON.stringify(file))
  const out = join(path, id + '.json')
  if (existsSync(out)) {
    const prior = read(out)
    assert.equal(prior.key, key, id)
    assert.deepEqual(
      prior.samples.map((s: { seed: number }) => s.seed),
      [23, 37, 43, 59, 71],
    )
    continue
  }
  const { set: ref, unitHeight, alpha } = readReference(root, originals.get(id))
  const lib = materialSource({ functions: materialPrimitives, definitions: file.definitions! })
  const samples = []
  for (const seed of [23, 37, 43, 59, 71]) {
    const plan = lib.resolve({
      id: 'development',
      body: { version: 1, compose: [{ use: e.use, options: { as: 'material', seed } }] },
      out: { ref: 'material', port: 'value' },
    })
    assert.ok(plan.ok, id)
    const tile = bakeMaterial(plan.value.surface, { width: 128, height: 128, extentM: e.extentM! })
    const {
      measurement: m,
      generated: g,
      morph,
    } = observe(tileValues(tile, e.extentM!), ref, tile, unitHeight, alpha)
    samples.push({
      seed,
      status: m.status,
      emss: m.emss,
      scores: m.scores,
      sphere: m.sphere,
      reasons: m.reasons,
      angle: g.angleDeg?.[2] ?? null,
      morph,
    })
  }
  writeFileSync(out + '.part', JSON.stringify({ id, key, samples }) + '\n')
  renameSync(out + '.part', out)
  if (++count % 10 === 0) console.log(part, count, id)
}
console.log({ part, count })
