import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { stringify } from 'yaml'
import { projectDigest } from 'everlight-engine/authoring'
import type { Result } from 'everlight-engine/result'
import { readWorldRecipe, packWorldRecipe, type Recipe } from '../src/index.js'

const read = (path: string) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8')
const entry = 'red-mesa.world.json'
const example = 'examples/procedural-world/red-mesa/'
const original = read(example + entry)
const model = {
  path: 'talus.model.json',
  text: read('examples/procedural-modeling/pickup/talus.model.json'),
}
const snapshot = (text = original, path = entry) => ({ entry: path, files: [model, { path, text }] })
function recipe(edit: (recipe: Recipe) => void) {
  const body = JSON.parse(original)
  edit(body)
  return snapshot(JSON.stringify(body))
}
function value<T>(r: Result<T>) {
  assert.ok(r.ok, JSON.stringify(!r.ok && r.error))
  return r.value
}
function error(r: Result<unknown>, code: string) {
  assert.ok(!r.ok, code)
  assert.equal(r.error.code, code)
  return r.error
}
test('ships the exact designed route and control tape, linking the original TALUS plan', () => {
  const frozen = 'docs/features/procedural-world/verification/'
  for (const f of [entry, 'drive-input.json']) assert.equal(read(example + f), read(frozen + f))
  const source = value(readWorldRecipe(snapshot()))
  assert.deepEqual(source.order, JSON.parse(read(frozen + 'contract-expected.json')).order)
  assert.equal(source.models.truck.source.digest, projectDigest(model.text))
  const span = value(source.span(['nodes', 2, 'args', 'anchors', 5, 'offsetM']))
  assert.equal(original.slice(span.start.offset, span.end.offset), '0')
  const yaml = value(readWorldRecipe(snapshot(stringify(source.recipe), 'mesa.world.yaml')))
  assert.equal(yaml.content, source.content)
  assert.notEqual(yaml.delivery.lock.source, source.delivery.lock.source)
  const packed = value(packWorldRecipe(source))
  const reopened = value(readWorldRecipe({ packageText: JSON.stringify(packed) }))
  assert.deepEqual(value(packWorldRecipe(reopened)), packed)
  assert.ok(Object.isFrozen(source.recipe.nodes[0].args.centerXZ))
})
test('rejects path aliases, dangling, duplicate and invalid roots and mutated packages', () => {
  for (const path of [
    '../a.world.json',
    'C:/foo.world.json',
    '/foo.world.json',
    'a//foo.world.json',
    'x\\y.world.json',
    'data:foo.world.json',
    'a/./foo.world.json',
  ]) {
    error(readWorldRecipe(snapshot(original, path)), 'pw.path')
  }
  const s = snapshot()
  error(
    readWorldRecipe({ ...s, files: [...s.files, { path: entry.toUpperCase(), text: original }] }),
    'pw.duplicate',
  )
  error(readWorldRecipe({ ...s, files: [...s.files, { path: 'unused', text: '' }] }), 'pw.reference')
  error(
    readWorldRecipe(snapshot(original.replace('"seed": 731', '"seed": 731, "seed": 0'))),
    'pw.schema',
  )
  const delivery = value(readWorldRecipe(snapshot())).delivery
  for (const mutate of [
    (d: typeof delivery) => (d.files[0].text += ' '),
    (d: typeof delivery) => (d.lock.source = projectDigest('x')),
    (d: typeof delivery) => (d.lock.operations['drive@1'] = projectDigest('a')),
  ]) {
    const d = structuredClone(delivery)
    mutate(d)
    error(readWorldRecipe({ packageText: JSON.stringify(d) }), 'pw.digest')
  }
  error(readWorldRecipe(recipe((r) => (r.assets.truck.digest = projectDigest('y')))), 'pw.digest')
})
test('rejects crossed types, missing dependencies, bad units, cycles, and duplicate logical IDs', () => {
  error(readWorldRecipe(recipe((r) => (r.nodes[2].read.land = 'light'))), 'pw.type')
  error(readWorldRecipe(recipe((r) => (r.nodes[2].read.land = 'missing'))), 'pw.reference')
  error(readWorldRecipe(recipe((r) => (r.nodes[2].read.land = 'finished'))), 'pw.cycle')
  error(readWorldRecipe(recipe((r) => (r.nodes[2].op = 'unknown@1'))), 'pw.operation')
  error(readWorldRecipe(recipe((r) => r.nodes.push(r.nodes[2]))), 'pw.duplicate')
  error(readWorldRecipe(recipe((r) => (r.nodes[2].args.anchors[1].id = 'start'))), 'pw.duplicate')
  error(readWorldRecipe(recipe((r) => (r.nodes[2].args.extra = 'test'))), 'pw.schema')
  error(readWorldRecipe(recipe((r) => Object.assign(r.space, { unit: 'mm' }))), 'pw.unit')
  error(readWorldRecipe(recipe((r) => (r.nodes[8].args.values.bedLength = -1))), 'pw.schema')
})
test('accepts exact static budgets and rejects the first overrun before generation', () => {
  const source = value(
    readWorldRecipe(snapshot(), {
      files: 2,
      rootBytes: Buffer.byteLength(original),
      nodes: 11,
      anchors: 13,
    }),
  )
  for (const limits of [
    { files: 1 },
    { rootBytes: Buffer.byteLength(original) - 1 },
    { nodes: 10 },
    { anchors: 12 },
    { depth: 3 },
    { edges: 4 },
    { passes: 3 },
    { terrainSamples: 1024 },
    { detailSamples: 240 },
  ]) {
    error(readWorldRecipe(snapshot(), limits), 'pw.budget')
  }
  assert.equal(source.delivery.files[0].text, original)
})
