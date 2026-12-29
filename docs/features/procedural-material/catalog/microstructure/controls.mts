// A fixed editing sequence, independent of fitting and never a candidate.
// Exercise the public editor graph instead of editing the baked planes.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdirSync, existsSync, writeFileSync } from 'node:fs'
import { createMaterialGraph, bakeMaterial, type MaterialTile } from '@everlight/rendering/material'
import {
  catalogHost,
  catalogRevision,
  openCatalogEntry,
} from '../../../../../examples/rendering/materials/catalog/index'
import { lines, read, hash } from '../improvement/reference.mjs'
import { index, keyOf } from './prior.mjs'
import { event } from './ledger.mjs'
import { span, strokes, paintEdges, reliefEdges } from './axes.mjs'

const [root, part = '0', parts = '1', ...subset] = process.argv.slice(2)
assert.ok(root && Number.isInteger(+parts) && Number.isInteger(+part) && +part >= 0 && +part < +parts)
const picks = index(lines('../microstructure/selection.jsonl'))
assert.ok(picks.size === 608 && subset.every((id) => picks.has(id)))
const out = join(root, 'edits')
mkdirSync(out, { recursive: true })
const sample = { width: 24, height: 24, extentM: [span, span] as const }
const digest = (tile: MaterialTile) => tile.planes.map((values) => hash(values))
const alpha = (tile: MaterialTile) => hash(tile.planes[0].filter((_, i) => i % 4 === 3))
const emission = (tile: MaterialTile) => hash(tile.planes[3].filter((_, i) => i % 4 !== 3))
const relief = (tile: MaterialTile) =>
  [0, 1, 2, 3].map((j) => hash(tile.planes[2].filter((_, i) => i % 4 === j)))
let done = 0
for (const [i, [id, pick]] of [...picks].entries()) {
  if (i % +parts !== +part || (subset.length && !subset.includes(id))) continue
  const file = join(out, id + '.json')
  const { serial, key, digest: pin } = pick
  const graph = openCatalogEntry(id)
  assert.equal(keyOf(graph), key, id)
  const model = createMaterialGraph({ ...catalogHost, source: graph })
  assert.equal(model.read().digest, pin)
  const name = graph.catalog?.use
  assert.ok(name)
  const bound = graph.definitions.find((d) => d.use === name)!.inputs.normalDepthM
  assert.ok(bound.kind === 'number' && bound.min === 0 && bound.max > 0)
  const path = strokes(bound.max)
  const depth = path[2].normalDepthM
  event(root, { stage: 'controls', id, serial, status: 'start' })
  try {
    const check = (target: typeof model = model) => {
      const { valid, issues, plan } = target.read()
      assert.ok(valid && plan, JSON.stringify(issues))
      return bakeMaterial(plan.surface, sample)
    }
    const change = (input: string, value: number) => {
      const e = model.apply({ op: 'set', as: 'material', input, value })
      assert.ok(e.ok, JSON.stringify(e.ok ? undefined : e.error))
    }
    const stroke = (step: number, from?: number) => {
      for (const [k, n] of Object.entries(path[step])) {
        if (from === undefined || Reflect.get(path[from], k) !== n) change(k, n)
      }
      return check()
    }
    const off = stroke(0)
    const paint = stroke(1, 0)
    const both = stroke(2, 1)
    const coarse = stroke(3, 2)
    assert.ok(model.undo().ok)
    assert.deepEqual(digest(check()), digest(both), id)
    const fine = stroke(4, 2)
    const pores = stroke(5, 4)
    assert.deepEqual(digest(stroke(6, 5)), digest(off), id)
    assert.ok(model.undo().ok && model.undo().ok)
    const saved = model.save()
    const reopen = createMaterialGraph({ ...catalogHost, source: JSON.stringify(saved) })
    assert.equal(reopen.read().digest, model.read().digest, id)
    assert.deepEqual(digest(check(reopen)), digest(fine), id)
    const runs = [off, paint, both, coarse, fine, pores]
    const planes = runs.map(digest)
    const slopes = runs.map(relief)
    for (const t of runs) {
      assert.equal(alpha(t), alpha(off), id)
      assert.equal(emission(t), emission(off), id)
      assert.equal(digest(t)[1], planes[0][1], id)
    }
    for (const [a, b] of paintEdges) {
      assert.notEqual(planes[a][0], planes[b][0], id)
      assert.deepEqual(planes[a].slice(1), planes[b].slice(1), id)
    }
    for (const [a, b] of reliefEdges) {
      assert.deepEqual(planes[a].slice(0, 2), planes[b].slice(0, 2), id)
      for (const [j, h] of slopes[a].entries()) assert.notEqual(h, slopes[b][j], id)
    }
    const row = {
      id,
      key,
      serial,
      revision: catalogRevision,
      depth,
      alpha: runs.map(alpha),
      emission: runs.map(emission),
      slopes,
      planes,
      saved: reopen.read().digest,
    }
    if (existsSync(file)) assert.deepEqual(row, read(file), id)
    else writeFileSync(file, JSON.stringify(row) + '\n', { flag: 'wx' })
    event(root, { stage: 'controls', id, serial, status: 'checked' })
    if (++done % 20 === 0) console.log(part, done, id)
  } catch (error) {
    event(root, { stage: 'controls', id, serial, status: 'failed', error: String(error).slice(0, 240) })
    throw error
  }
}
console.log(part, 'checked', done)
