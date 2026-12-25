import test from 'node:test'
import assert from 'node:assert/strict'
import { defineWorld } from '../../../src/engine/world'
import { defineWorkspace, refs } from '../src/model/workspace'
import { Editor } from '../src/model/editor'
import { importPlan, inspectImport, projectDesk, worldFilename } from '../src/model/imports'
import { openPackage, savePackage } from '../src/model/package'
import initial from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
import boreal from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import solace from '../../../examples/studio/worlds/02-solace.json' with { type: 'json' }
import matterhorn from '../../../examples/studio/worlds/09-matterhorn.json' with { type: 'json' }
const enter = () =>
  new Editor(
    projectDesk(initial, defineWorld(solace), '02-solace.json'),
    defineWorld(solace),
    async () => {},
  )
function pack() {
  const e = new Editor(defineWorkspace(initial), defineWorld(boreal), async () => {})
  e.addTool('assets')
  e.annotate({ kind: 'explain', from: 'view', to: 'pinned', label: '동쪽' })
  e.annotate({ kind: 'bookmark', spot: { name: '전체', x: 0, y: 0, scale: 1 } })
  return e.exportLayout()
}
test('a local project uses its own source and feature IDs, empty worlds remain selectable', () => {
  const e = enter()
  assert.equal(e.workspace.documents.world, 'worlds/02-solace.json')
  assert.equal(e.target('pinned'), 'high-keep')
  assert.equal(e.target('following'), 'tower')
  const desk = projectDesk(initial, defineWorld(matterhorn), '09-matterhorn.json')
  assert.ok(desk.objects.every((t) => t.kind === 'viewport' || t.target.kind === 'selection'))
  assert.throws(() => projectDesk(initial, defineWorld(solace), '../other.json'))
})
test('cross-project composition needs explicit pin mapping and resolves tool, scope, link and bookmark names', () => {
  const e = enter(),
    incoming = pack()
  const info = inspectImport(e, incoming)
  assert.ok(info.ok)
  assert.deepEqual(info.value.collisions, ['view', 'pinned', 'following'])
  assert.deepEqual(info.value.missing, ['east-guard'])
  for (const [prefix, pins] of [
    ['', {}],
    ['foreign', {}],
    ['foreign', { 'east-guard': 'missing' }],
  ] as const) {
    assert.ok(!importPlan(e, incoming, { mode: 'merge', prefix, pins }).ok)
  }
  const options = { mode: 'merge' as const, prefix: 'foreign', pins: { 'east-guard': 'inner' } }
  const result = importPlan(e, incoming, options)
  assert.ok(result.ok)
  const desk = result.value
  assert.deepEqual(openPackage(savePackage(desk)), desk)
  assert.ok(e.openLayout(savePackage(desk)).ok)
  assert.deepEqual(e.game.world, defineWorld(solace))
  assert.equal(e.game.revision, 0)
  assert.equal(e.kind('foreign-assets-1'), 'assets')
  assert.equal(e.target('foreign-pinned'), 'inner')
  assert.equal(e.target('pinned'), 'high-keep')
  e.select('foreign-scene', 'overpass')
  assert.equal(e.target('foreign-following'), 'overpass')
  assert.equal(e.target('following'), 'tower')
  assert.equal(e.notes.links[0].from, 'foreign-view')
  assert.equal(e.notes.bookmarks[0].name, 'foreign · 전체')
  assert.equal(new Set(refs(e.workspace.layout)).size, 7)
  assert.ok(!importPlan(e, incoming, options).ok)
  e.travelLayout('undo')
  assert.equal(e.workspace.objects.length, 3)
  assert.equal(e.game.revision, 0)
})
test('retargeted replacement is explicit and an unsupported extension never downgrades silently', () => {
  const e = enter()
  const source = pack()
  const result = importPlan(e, source, { mode: 'replace', prefix: '', pins: { 'east-guard': 'tower' } })
  assert.ok(result.ok)
  assert.equal(result.value.workspace.objects.length, 4)
  assert.deepEqual(result.value.workspace.documents, e.workspace.documents)
  const broken = JSON.parse(JSON.stringify(source))
  broken.notes.tools[0].kind = 'absent-widget'
  const problem = inspectImport(e, broken)
  assert.ok(!problem.ok)
  assert.equal(problem.error.code, 'package.extension')
  assert.deepEqual(problem.error.path, ['notes', 'tools', 0, 'kind'])
  assert.equal(e.layoutRevision, 0)
})

test('standalone tools without a feature binding never create an unselected pin during relink', () => {
  const e = new Editor(defineWorkspace(initial), defineWorld(boreal), async () => {})
  assert.ok(e.openToolTab('signals').ok)
  assert.ok(e.openToolTab('assets').ok)
  const data = e.exportLayout()
  const fresh = enter()
  const info = inspectImport(fresh, data)
  assert.ok(info.ok)
  assert.deepEqual(info.value.missing, ['east-guard'])
  const plan = importPlan(fresh, data, { mode: 'replace', prefix: '', pins: { 'east-guard': 'inner' } })
  assert.ok(plan.ok)
  assert.deepEqual(plan.value.workspace.layout, e.workspace.layout)
  assert.deepEqual(plan.value.notes, e.notes)
})

test('JSON export follows the source filename without exposing a directory or changing the layout reference', () => {
  assert.equal(worldFilename('worlds/01-boreal.json'), '01-boreal.json')
  assert.equal(worldFilename('worlds/showcase.morning.yaml'), 'showcase.morning.json')
  assert.equal(worldFilename('기록/일몰.yml'), '일몰.json')
  assert.equal(worldFilename('worlds/'), 'world.json')
})
