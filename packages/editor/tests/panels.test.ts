import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defineWorld } from '../../../src/engine/world'
import { defineWorkspace } from '../src/model/workspace'
import { Editor } from '../src/model/editor'
import { catalog, registryFor, declarePanel } from '../src/model/registry'
import { openPackage, savePackage, saveV1, saveWorkspaceV1 } from '../src/model/package'
import source from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import reference from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }

const setup = () => new Editor(defineWorkspace(reference), defineWorld(source), async () => {})
const meter = () =>
  declarePanel({
    id: 'meter',
    title: '측정',
    version: 1,
    renderer: 'controls',
    properties: [{ id: 'limit', type: 'number', min: 0, max: 300 }],
  })
test('thirteen standard panels and a new extension have the same factory, independent sessions and lossless layout', () => {
  const e = setup()
  assert.ok(e.installPanels([meter()]).ok)
  const kinds = [...Object.keys(catalog), 'meter']
  assert.equal(kinds.length, 14)
  let count = 0
  for (const kind of kinds) {
    const def = registryFor(e.notes).get(kind)
    assert.deepEqual(def, JSON.parse(JSON.stringify(def)))
    assert.equal(def.id, kind)
    assert.ok(def.commands.includes('duplicate'))
    const opened = e.addTool(kind)
    assert.ok(opened.ok, kind)
    const id = opened.value
    assert.equal(e.definition(id).id, kind)
    e.instances.own(id, () => count++)
    e.scroll.set(id, [5, 9])
    assert.ok(e.layout([{ kind: 'place', id, position: [82, 73] }]).ok)
    assert.deepEqual(e.scroll.get(id), [5, 9])
    const as = id + '-copy'
    assert.ok(e.layout([{ kind: 'duplicate', id, as }]).ok)
    assert.equal(e.kind(as), kind)
    assert.equal(e.scroll.has(as), false)
    const saved = e.exportLayout()
    assert.deepEqual(savePackage(openPackage(JSON.parse(JSON.stringify(saved)))), saved)
    assert.ok(e.layout([{ kind: 'close', id: as }]).ok)
    assert.ok(e.layout([{ kind: 'close', id }]).ok)
    assert.equal(e.scroll.has(id), false)
  }
  assert.equal(count, kinds.length)
  assert.equal(e.instances.size, 0)
  assert.equal(e.game.revision, 0)
})
test('definition conflicts, adapter versions, unknown property values and lossy downgrade fail before publication', () => {
  const e = setup()
  const stable = e.exportLayout()
  for (const defs of [
    [meter(), meter()],
    [{ ...meter(), id: 'viewport' }],
    [{ ...meter(), renderer: 'missing' }],
    [{ ...meter(), dependencies: [{ id: 'missing', version: 1 }] }],
  ]) {
    assert.equal(e.installPanels(defs).ok, false)
    assert.deepEqual(e.exportLayout(), stable)
  }
  assert.deepEqual(saveV1(e), reference)
  assert.deepEqual(saveWorkspaceV1(e), reference)
  const legacy = setup()
  assert.ok(legacy.addTool('profiler').ok)
  assert.throws(() => saveWorkspaceV1(legacy), /tools/)
  assert.deepEqual(saveV1(openPackage(saveV1(legacy))), saveV1(legacy))
  assert.ok(e.installPanels([meter()]).ok)
  const created = e.openToolTab('meter')
  assert.ok(created.ok)
  const id = created.value
  assert.ok(e.configurePanel(id, { limit: 200 }).ok)
  const before = e.exportLayout()
  assert.equal(before.version, 2)
  const invalidCases: Array<ReturnType<Editor['propertiesOf']>> = [
    { limit: '200' },
    { limit: 301 },
    { unknown: true },
  ]
  for (const invalid of invalidCases) {
    assert.ok(!e.configurePanel(id, invalid).ok)
    assert.deepEqual(e.exportLayout(), before)
  }
  assert.throws(() => saveV1(e), /definitions/)
  const bad = JSON.parse(JSON.stringify(before))
  bad.notes.tools[0].version = 33
  assert.equal(e.openLayout(bad).ok, false)
  assert.deepEqual(e.exportLayout(), before)
  assert.ok(e.tab({ kind: 'new', at: e.activeTab.id, copy: true }).ok)
  const copy = e.notes.tools.find((t) => t.id !== id)!
  assert.ok(e.configurePanel(copy.id, { limit: 120 }).ok)
  assert.equal(e.propertiesOf(id).limit, 200)
  assert.equal(e.propertiesOf(copy.id).limit, 120)
  assert.ok(setup().openLayout(e.exportLayout()).ok)
  assert.equal(setup().addTool('meter').ok, false)
})
test('moving a panel with a draft to a new tab keeps the buffer, closing requires explicit discard', () => {
  const e = setup()
  const added = e.addTool('declaration')
  assert.ok(added.ok)
  const id = added.value
  e.text(id, 'json', '{')
  assert.ok(e.tab({ kind: 'transfer', tool: id, pin: 'unselected' }).ok)
  assert.equal(e.sources.get(id)?.text, '{')
  assert.ok(!e.tab({ kind: 'close', id: e.activeTab.id }).ok)
  e.discard(id)
  assert.ok(e.tab({ kind: 'close', id: e.activeTab.id }).ok)
})
