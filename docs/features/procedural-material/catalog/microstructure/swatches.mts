// Inspect only already charged graphs. This probe never changes an argument.
import { join } from 'node:path'
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { bakeMaterial, createMaterialGraph, type MaterialGraphFile } from '@everlight/rendering/material'
import { openCatalogEntry, catalogHost } from '../../../../../examples/rendering/materials/catalog/index'
import { grid, fixed, colorProbe } from '../color-probe.mts'
import { hash, read } from '../improvement/reference.mjs'
import { stages } from './archive.mjs'
import { table, swatchCheck } from './screen.mjs'
import { earlier } from './swatch.mjs'
import { event } from './ledger.mjs'
import { ids, keyOf, original, readGraph } from './prior.mjs'

const [root, mode, ...trial] = process.argv.slice(2)
assert.ok(root && ['compare', 'screen'].includes(mode))
const dir = join(root, mode === 'compare' ? 'swatches' : 'checks-24')
mkdirSync(dir, { recursive: true })
function inspect(graph: MaterialGraphFile, key: string) {
  assert.equal(keyOf(graph), key)
  const state = createMaterialGraph({ source: graph, ...catalogHost }).read()
  assert.ok(state.valid && state.plan)
  const tile = bakeMaterial(state.plan.surface, {
    width: grid,
    height: grid,
    extentM: graph.catalog!.extentM!,
  })
  const { vector } = colorProbe(tile)
  assert.ok(vector)
  return { key, planes: tile.planes.map((p) => hash(p)), observed: vector.map(fixed) }
}
function store(path: string, data: unknown) {
  if (existsSync(path)) assert.deepEqual(read(path), data)
  else writeFileSync(path, JSON.stringify(data) + '\n', { flag: 'wx' })
}
if (mode === 'screen') {
  const names = trial.length ? trial : stages
  assert.equal(names[0], 'p4')
  const { data } = table(root, names, true)
  let attempted = 0,
    retained = 0,
    vetoed = 0
  for (const record of data) {
    const { id } = record
    const result = swatchCheck(record, ({ stage, recipe, serial, key }: any) => {
      const file = join(dir, serial + '.json')
      if (existsSync(file)) return read(file)
      const graph = readGraph(join(root, stage, recipe, id + '.graph'), key)
      event(root, { stage: 'swatch', serial, id, status: 'start' })
      const visit = { id, serial, ...inspect(graph, key) }
      store(file, visit)
      event(root, { stage: 'swatch', serial, id, status: 'checked' })
      return visit
    })
    attempted += result.attempts.length
    if (result.row.raw === original.get(id).samples[1].raw) retained++
    if (result.attempts.length > 1) vetoed++
  }
  console.log({ subjects: data.length, attempted, vetoed, retained })
} else {
  assert.equal(trial.length, 0)
  for (const id of ids) {
    const prior = original.get(id).samples[1]
    const before = inspect(
      readGraph(join(root, 'native/before-graphs', id + '.json'), prior.key),
      prior.key,
    )
    assert.deepEqual(before.observed, earlier(id), id)
    const graph = openCatalogEntry(id)
    const after = inspect(graph, keyOf(graph))
    store(join(dir, id + '.json'), { id, before, after })
  }
  console.log({ compared: ids.length })
}
