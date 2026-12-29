import { join } from 'node:path'
import { mkdirSync, writeFileSync, existsSync, renameSync } from 'node:fs'
import assert from 'node:assert/strict'
import { createMaterialGraph, bakeMaterial, type MaterialTile } from '@everlight/rendering/material'
import { catalogHost } from '../../../../../examples/rendering/materials/catalog/index'
import { rows } from '../audit.mjs'
import { hash, read, readReference, readCandidate } from '../improvement/reference.mjs'
import { tileValues, evaluate, describe } from '../improvement/observations.mts'
import { index, readGraph, summary, scope, parentTrial } from './prior.mjs'
import { event } from './ledger.mjs'
import { bands } from './measures.mts'

const [base, folder, name, part, count, ...ids] = process.argv.slice(2)
const dir = join(folder, name)
const out = join(dir, 'small')
mkdirSync(out, { recursive: true })
const sources = index(rows, 'asset_id')
const impact = scope(join(base, 'native/after-graphs'))
const recipes = ['paired', 'pigment', 'contour', 'neutral']
const signature = (tile: MaterialTile) => tile.planes.map((x) => hash(x))
let done = 0
for (const [i, id] of Array.from(impact.keys()).entries()) {
  if (i % +count !== +part || (ids.length && !ids.includes(id))) continue
  const old = summary.get(id)
  const file = join(out, id + '.json')
  const entries = recipes.map((variant) => read(join(dir, variant, id + '.json')))
  const charges = entries.map(({ serial }) => serial)
  if (existsSync(file)) {
    assert.deepEqual(
      read(file).samples.map((s: any) => s.serial),
      charges,
    )
    continue
  }
  const { set: ref, alpha: mask, evidence } = readReference(base, sources.get(id))
  const { meta, tile } = readCandidate(base, old.stage, id)
  assert.equal(meta.sha256, old.raw)
  const before = signature(tile)
  const parent = parentTrial(folder, name, id)
  const contourBase = parent
    ? read(join(folder, parent, 'small', id + '.json')).samples[0].planes
    : entries[0].params.registration
      ? signature(readCandidate(folder, 's7/coarse', id).tile)
      : before
  const { set, alpha } = tileValues(tile, meta.extentM)
  assert.deepEqual(evaluate(ref, set, alpha, mask), old.measurement, id)
  const results = new Map<number, any>()
  event(folder, { stage: name + '/128', id, charges, status: 'start' })
  try {
    const samples = entries.map(({ serial, recipe, digest, key }) => {
      if (results.has(serial)) return { ...results.get(serial), recipe }
      const source = readGraph(join(dir, recipe, id + '.graph'), key)
      const state = createMaterialGraph({ ...catalogHost, source }).read()
      assert.ok(state.valid && state.plan)
      assert.equal(state.digest, digest)
      const generated = bakeMaterial(state.plan.surface, {
        width: 128,
        height: 128,
        extentM: meta.extentM,
      })
      const planes = signature(generated)
      const { set: s, alpha: a } = tileValues(generated, meta.extentM)
      const measurement = evaluate(ref, s, a, mask)
      for (let k = 0; k < a.length; k++) assert.equal(a[k], alpha[k])
      const result = {
        serial,
        recipe,
        key,
        digest,
        planes,
        ...measurement,
        angles: describe(s, a).angleDeg,
        frequencies: bands(s, !!ref.normal),
      }
      assert.equal(planes[1], contourBase[1], id + ' invariant finish')
      results.set(serial, result)
      return result
    })
    const [both, color, normal, off] = samples
    if (name === 'p7' && entries[0].params.toneCurve)
      assert.deepEqual(off.planes.slice(1), contourBase.slice(1), id + ' color fit')
    else assert.deepEqual(off.planes, contourBase, id + ' identity')
    assert.deepEqual(color.planes, [both.planes[0], ...off.planes.slice(1)], id + ' pigment only')
    assert.deepEqual(normal.planes, [off.planes[0], ...both.planes.slice(1)], id + ' height only')
    const result = {
      id,
      original: old.raw,
      source: evidence.colorKey,
      before,
      ...((name === 'p7' || parent) && { contourBase }),
      after: both.planes,
      samples,
    }
    writeFileSync(file + '.part', JSON.stringify(result) + '\n')
    renameSync(file + '.part', file)
    event(folder, { stage: name + '/128', id, charges, status: 'checked' })
    if (++done % 10 === 0 || (ids.length > 0 && ids.length < 20))
      console.log(part, id, ...samples.map((s) => s.emss ?? s.status))
  } catch (err) {
    event(folder, {
      stage: name + '/128',
      id,
      charges,
      status: 'failed',
      error: String(err).slice(0, 300),
    })
    throw err
  }
}
console.log(part, 'done', done)
