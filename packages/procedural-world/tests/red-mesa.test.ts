import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { openModelProject } from 'everlight-engine/modeling'
import { openRecipe, type WorldDocument } from '@everlight/procedural-world'
import { generateTerrain } from '@everlight/procedural-world/terrain'
import {
  driveSignature,
  hash,
  modelSignature,
  terrainSignature,
  value,
  type Tape,
} from './red-mesa-products.js'

const file = (name: string) =>
  readFileSync(new URL('../../../examples/' + name, import.meta.url), 'utf8')
const root = file('procedural-world/red-mesa/red-mesa.world.json')
const tape = JSON.parse(file('procedural-world/red-mesa/drive-input.json')) as Tape
const talus = file('procedural-modeling/pickup/talus.model.json')
const expected = JSON.parse(
  readFileSync(
    new URL(
      '../../../docs/features/procedural-world/verification/contract-expected.json',
      import.meta.url,
    ),
    'utf8',
  ),
)

function cold(doc: WorldDocument) {
  const worker = fileURLToPath(new URL('./red-mesa-reopen.ts', import.meta.url))
  const input = JSON.stringify({ packageText: JSON.stringify(value(doc.pack())), tape })
  return JSON.parse(
    execFileSync(process.execPath, ['--import', 'tsx', worker], { input, encoding: 'utf8' }),
  )
}
const edits = [
  ['main', ['anchors', 5, 'offsetM'], 12],
  ['pickup', ['values', 'bedLength'], 2080],
  ['facades', ['overrides', 0, 'finish'], 'sand'],
  ['light', ['preset'], 'sunset'],
] as const

test('A, B, C and D create driveable worlds, incremental changes match terrain, model and tick outputs in clean processes', () => {
  const a = value(openRecipe(root, talus))
  const initial = generateTerrain(a.recipe)
  const before = terrainSignature(initial)
  const base = modelSignature(a.source)
  const trace = driveSignature(a, initial, tape)
  const summaries: Record<string, unknown> = { A: { ...before, ...trace, geometry: base.geometry } }
  assert.ok(Math.abs(initial.main.length - expected.route.base.lengthM) < 1e-6)
  assert.ok(initial.buildings.length > 0 && initial.sites.length > 0)
  for (const key of ['B', 'C', 'D']) {
    const recipe = JSON.parse(root)
    if (key !== 'C') recipe.seed = 941
    if (key !== 'B') recipe.nodes[2].args.anchors[11].xyz[0] = -60
    const d = value(openRecipe(JSON.stringify(recipe), talus))
    const t = generateTerrain(d.recipe)
    const stats = terrainSignature(t)
    assert.equal(stats.relief === before.relief, key === 'C')
    assert.equal(stats.main === before.main, key === 'B')
    assert.equal(t.culvert.down, t.land.outletIndex)
    assert.ok(
      Math.abs(t.main.length - (key === 'B' ? expected.route.base : expected.route.other).lengthM) <
        1e-6,
    )
    summaries[key] = { ...stats, ...driveSignature(d, t, tape) }
    d.dispose()
  }
  for (const [node, path, v] of edits) {
    const candidate = value(a.stage(node, path, v))
    const edited = generateTerrain(candidate.recipe, initial)
    const incremental = modelSignature(candidate.source, base.model)
    value(a.publish(candidate, { stationary: true, supported: true }))
    const reopened = cold(a)
    assert.equal(reopened.content, a.source.content, node)
    const signature = terrainSignature(edited)
    const replay = driveSignature(a, edited, tape)
    assert.deepEqual(signature, reopened.terrain, node)
    assert.deepEqual(replay, reopened.drive, node)
    assert.equal(incremental.geometry, reopened.geometry, node)
    assert.equal(initial.land, edited.land)
    assert.equal(signature.relief, before.relief)
    assert.equal(incremental.geometry === base.geometry, node !== 'pickup')
    if (node === 'main') {
      assert.notEqual(before.main, signature.main)
      assert.notEqual(before.graded, signature.graded)
      assert.notEqual(before.access, signature.access)
      assert.notEqual(before.placement, signature.placement)
      assert.ok(Math.abs(edited.main.length - initial.main.length - expected.route.deltaM) < 1e-6)
      const affected = edited.main.spans.flatMap((s, i) =>
        s === initial.main.spans[i] ? [] : [edited.main.anchors[i].id],
      )
      assert.deepEqual(affected, expected.route.affected)
    } else if (node === 'facades') {
      assert.notEqual(signature.placement, before.placement)
      assert.equal(signature.graded, before.graded)
      assert.equal(hash(edited.sites, edited.obstacles), hash(initial.sites, initial.obstacles))
    } else assert.deepEqual(signature, before)
    if (node === 'pickup') {
      const modelDoc = value(openModelProject(a.source.models.truck, { scope: a.scope }))
      try {
        value(modelDoc.edit({ bedLength: 2080 }))
        assert.deepEqual(modelDoc.read().model.dimensions.axles, incremental.model.dimensions.axles)
        assert.notEqual(replay.trace, trace.trace)
      } finally {
        modelDoc.dispose()
      }
    }
    if (node === 'light' || node === 'facades') assert.deepEqual(replay, trace)
    summaries[node] = { ...signature, ...replay, geometry: incremental.geometry }
    const undo = value(a.stageUndo())
    const restored = generateTerrain(undo.recipe, edited)
    value(a.publish(undo, { stationary: true, supported: true }))
    assert.deepEqual(terrainSignature(restored), before, node)
    assert.deepEqual(driveSignature(a, restored, tape), trace, node)
    assert.equal(modelSignature(undo.source, incremental.model).geometry, base.geometry)
    assert.equal(a.text(), root)
  }
  console.log('Red Mesa CPU products', JSON.stringify(summaries))
  a.dispose()
})
