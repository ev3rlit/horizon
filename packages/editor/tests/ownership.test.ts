import { test } from 'node:test'
import assert from 'node:assert/strict'
import initial from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
import original from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import { defineWorld } from '../../../src/engine/world'
import { Editor } from '../src/model/editor'
import { planWorld } from '../src/model/edit'
import { defineWorkspace } from '../src/model/workspace'

const setup = () => new Editor(defineWorkspace(initial), defineWorld(original), async () => {})
const version = { document: 'world', revision: 0 }
test('copy and world translation compose across architecture kinds without aliasing points', () => {
  const e = setup()
  const base = structuredClone(e.game)
  for (const f of e.game.world.architecture.features) {
    const id = f.id!,
      as = id + '-copy'
    const made = planWorld(e.game, [
      { kind: 'copyFeature', ...version, id, as },
      { kind: 'translate', ...version, id: as, by: [20, 10, -5], unit: 'm' },
    ])
    assert.ok(made.ok)
    const next = made.value.world.architecture.features.at(-1)!
    assert.equal(next.id, as)
    assert.equal(next.kind, f.kind)
    const points = (item: typeof f) =>
      item.kind === 'spire' ? [item.base] : item.kind === 'halo' ? [item.center] : item.path
    assert.deepEqual(
      points(next),
      points(f).map(([x, y, z]) => [x + 20, y + 10, z - 5]),
    )
    const invalid = planWorld(e.game, [
      { kind: 'copyFeature', ...version, id, as },
      { kind: 'translate', ...version, id: as, by: [0, 8, 0], unit: '°' },
    ])
    assert.ok(!invalid.ok)
    assert.equal(invalid.error.code, 'unit.mismatch')
    assert.ok(!planWorld(e.game, [{ kind: 'copyFeature', ...version, id, as: id }]).ok)
    assert.deepEqual(e.game, base)
  }
})
test('hierarchy and selection have separate ownership, version conflicts keep the draft', async () => {
  const e = setup()
  assert.ok(e.addTool('hierarchy').ok)
  const id = 'hierarchy-1'
  e.select('scene', 'east-guard')
  e.beginCopy(id)
  e.updateCopy(id, { as: 'east-field', offset: '252' })
  e.select('scene', 'west-guard')
  assert.equal(e.copies.get(id)?.id, 'east-guard')
  assert.equal(e.pendingCount, 1)
  assert.ok(!e.travelLayout('undo').ok)
  assert.ok(!e.openLayout(initial).ok)
  assert.ok((await e.commitCopy(id)).ok)
  assert.equal(e.game.world.architecture.features.at(-1)?.id, 'east-field')
  assert.equal(e.pendingCount, 0)
  assert.equal(e.game.revision, 1)
  assert.equal(e.target('following'), 'east-field')
  e.beginCopy(id)
  e.input('pinned', 'height', '560')
  await e.commit('pinned')
  const refused = await e.commitCopy(id)
  assert.ok(!refused.ok)
  assert.equal(refused.error.code, 'revision.conflict')
  assert.deepEqual(refused.error.path, ['architecture', 'features', 'east-field'])
  assert.equal(e.pendingCount, 1)
  e.discard(id)
  assert.ok(e.layout([{ kind: 'close', id }]).ok)
  assert.ok((await e.travelGame('undo')).ok)
  assert.ok((await e.travelGame('undo')).ok)
  assert.deepEqual(e.game.world, defineWorld(original))
})
test('unsaved UI trees block layout replacement, hidden undo and command approval', async () => {
  const e = setup()
  e.addTool('ui')
  const id = 'ui-1',
    file = e.widget(id)
  const previous = file.current.tree
  const command = {
    kind: 'everlight.commands',
    id: 'close',
    version: 1,
    base: { document: initial.documents.world, game: 0, layout: 1 },
    steps: [{ id: 'layout', kind: 'workspace.open', package: initial }],
  }
  const plan = e.review(command, { game: false, workspace: true })
  assert.ok(plan.ok)
  const data = JSON.parse(JSON.stringify(previous).replace('구름량', '안개'))
  assert.ok(file.commit(0, data).ok)
  assert.ok(file.dirty)
  assert.ok(!(await e.applyReview(plan.value)).ok)
  assert.ok(!e.travelLayout('undo').ok)
  assert.ok(!e.layout([{ kind: 'close', id }]).ok)
  assert.equal(e.error?.code, 'ui.unsaved')
  assert.equal(e.widget(id), file)
  assert.deepEqual(file.current.tree, data)
  file.revert()
  assert.ok(!file.dirty)
  file.travel('undo')
  assert.ok(file.dirty)
  file.markExported()
  assert.ok(!file.dirty)
  assert.ok(e.layout([{ kind: 'close', id }]).ok)
  assert.ok(e.travelLayout('undo').ok)
  assert.notEqual(e.widget(id), file)
  assert.deepEqual(e.widget(id).current.tree, previous)
  assert.equal(e.game.revision, 0)
})
