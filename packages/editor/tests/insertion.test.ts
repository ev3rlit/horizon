import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defineWorld } from '../../engine/src/world'
import { Editor, type InsertTarget } from '../src/model/editor'
import { remapWires, type Wire } from '../src/panels/bindings'
import { allSheets, deckOf, remap, scopeOf } from '../src/model/canvases'
import { defineWorkspace, refs, type Canvas } from '../src/model/workspace'
import { openPackage, saveV1 } from '../src/model/package'
import { port } from '../src/panels/definition'
import { captureSheet } from '../src/panels/sheets'
import {
  CanvasLibrary,
  spellimalsCanvas,
  worldCanvas,
  towers,
  derive,
  transform,
} from '../src/panels/recipes'
import sample from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
import original from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import proposal from '../../../docs/features/reinforcement-learning-editor/v2/default.canvas.example.json' with { type: 'json' }

const setup = () =>
  new Editor(defineWorkspace(sample), defineWorld(original), async () =>
    assert.fail('game must stay installed'),
  )
const target = (e: Editor): InsertTarget => ({
  sheet: e.activeTab.id,
  revision: e.layoutRevision,
  position: [-38, 221],
})
function apply(e: Editor, where = target(e)) {
  const res = e.insertCanvas(spellimalsCanvas, {}, where)
  assert(res.ok)
  return res.value
}
test('template application is one atomic layout edit, preserves other objects, isolates copies, survives save and undo', () => {
  assert.deepEqual(spellimalsCanvas, proposal)
  const e = setup()
  const before = e.exportLayout()
  const ids = apply(e)
  const placed = e.exportLayout()
  const other = apply(e, { ...target(e), position: [2010.25, -24.5] })
  assert.equal(e.layoutRevision, 2)
  assert.equal(e.game.revision, 0)
  assert.equal(allSheets(deckOf(e)).length, 1)
  assert.equal(new Set([...ids.values(), ...other.values()]).size, 28)
  assert.equal(e.notes.origins, undefined)
  const board = e.activeTab.layout as Canvas
  assert.deepEqual(board.children.slice(0, sample.layout.children.length), sample.layout.children)
  assert.deepEqual(board.children[2].position, [-38, 221])
  assert.deepEqual(board.children[9].position, [2010.25, -24.5])
  assert.equal(e.notes.bindings?.length, 30)
  for (const copy of [ids, other]) {
    const set = new Set(copy.values())
    const edges: Wire[] = e.notes.bindings!.filter((w) => set.has(w.from.tool))
    assert.equal(edges.length, 15)
    assert(edges.every((w) => set.has(w.to.tool)))
    assert.equal(edges.filter((w) => w.from.port === 'run').length, 7)
    assert.equal(edges.filter((w) => w.from.port === 'decision').length, 8)
  }
  const saved = JSON.parse(JSON.stringify(e.exportLayout()))
  assert.equal(saved.version, 2)
  assert.throws(() => saveV1(e))
  const restored = openPackage(saved)
  assert.deepEqual(restored.notes.bindings, e.notes.bindings)
  assert.deepEqual(restored.workspace, e.workspace)
  assert(e.travelLayout('undo').ok)
  assert.deepEqual(e.exportLayout(), placed)
  assert(e.travelLayout('undo').ok)
  assert.deepEqual(e.exportLayout(), before)
})
test('same insertion command works in an empty tab, edited user recipes and nested boards', () => {
  const e = setup()
  assert(e.tab({ kind: 'new', at: e.activeTab.id }).ok)
  const empty = e.exportLayout()
  const identities = apply(e, { ...target(e), position: [0, 0] })
  const { recipe } = captureSheet(e, e.activeTab.id, 'mine', '내 배치')
  const asPlan = new CanvasLibrary([recipe])
  const expected = structuredClone(asPlan.get(spellimalsCanvas))
  remap(expected.layout, identities)
  expected.bindings = remapWires(expected.bindings, identities)
  for (const member of expected.members) member.id = identities.get(member.id)!
  const actual = asPlan.get(recipe)
  assert.deepEqual(actual.layout, expected.layout)
  assert.deepEqual(actual.bindings, expected.bindings)
  assert.deepEqual(actual.members, expected.members)
  assert(e.travelLayout('undo').ok)
  assert.deepEqual(e.exportLayout(), empty)
  const user = derive(worldCanvas, 'another', '이름을 바꾼 배치')
  assert(e.installLibrary([], [user]).ok)
  assert(e.insertCanvas(user, {}, target(e)).ok)
  const layout = e.activeTab.layout as Canvas
  const group: Canvas = {
    kind: 'canvas',
    children: [{ position: [45, 70], size: [640, 480], content: layout }],
  }
  assert(e.layout([{ kind: 'layout', layout: group }]).ok)
  const sheet = e.activeTab.id
  const ids = apply(e, { ...target(e), path: [0] })
  const root = scopeOf(e, sheet).layout as Canvas
  assert.equal(root.children.length, 1)
  const nested = root.children[0].content as Canvas
  assert.deepEqual(nested.children[2].position, [-38, 221])
  assert(refs(nested).includes(ids.get('hand')!))
  assert.equal(allSheets(deckOf(e)).length, 2)
})
test('insert refuses stale targets, invalid paths, missing parameters, bad port contracts and public reference pins', () => {
  const e = setup()
  const stale = target(e)
  const ids = apply(e)
  const prior = e.exportLayout()
  const wrong = { sheet: 'absent', revision: e.layoutRevision }
  for (const where of [stale, wrong, { ...target(e), path: [1] }])
    assert(!e.insertCanvas(spellimalsCanvas, {}, where).ok)
  assert(!e.addTool('rl-source', undefined, undefined, 1, stale).ok)
  assert(!e.insertCanvas(towers, {}, target(e)).ok)
  assert(
    !e.wire({
      from: { tool: ids.get('source')!, port: 'run' },
      to: { tool: ids.get('hand')!, port: 'decision' },
    }).ok,
  )
  assert(
    !port.safeParse({ id: 'run', type: 'reference', clock: 'document', contract: 'training-run-v1' })
      .success,
  )
  assert(!port.safeParse({ id: 'run', type: 'reference', clock: 'selection' }).success)
  const p = transform({ kind: 'override', id: 'hand', patch: { pins: { decision: 'literal' } } })(
    derive(spellimalsCanvas, 'pinned', '잘못된 참조'),
  )
  assert.throws(() => new CanvasLibrary([p]))
  assert.deepEqual(e.exportLayout(), prior)
  assert.equal(e.layoutRevision, 1)
})
test('inserting into an existing derived canvas preserves provenance and rejects overflow before publishing', () => {
  const e = setup()
  assert(e.openCanvasCopy(worldCanvas, {}).ok)
  const origin = structuredClone(e.notes.origins)
  apply(e)
  assert.deepEqual(e.notes.origins, origin)
  const snap = e.exportLayout()
  const ids = Array.from({ length: 243 }, (_, i) => 'id-' + i)
  const layout: Canvas = {
    kind: 'canvas',
    children: ids.map((id, i) => ({ content: { ref: id }, position: [i, 0], size: [220, 180] })),
  }
  assert(
    e.openLayout({ ...sample, layout, objects: ids.map((id) => ({ ...sample.objects[0], id })) }).ok,
  )
  const revision = e.layoutRevision
  assert(!e.insertCanvas(spellimalsCanvas, {}, target(e)).ok)
  assert.equal(e.layoutRevision, revision)
  assert.equal(e.workspace.objects.length, 243)
  assert(e.travelLayout('undo').ok)
  assert.deepEqual(e.exportLayout(), snap)
})
