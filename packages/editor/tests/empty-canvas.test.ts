import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Editor } from '../src/model/editor'
import { defineWorld } from '../../engine/src/world'
import { allSheets, deckOf, scopeOf } from '../src/model/canvases'
import { arrange, changeWorkspace, defineWorkspace, type Canvas } from '../src/model/workspace'
import { addInSheet, openPackage, savePackage, saveV1, saveWorkspaceV1 } from '../src/model/package'
import { canvasBounds, fit, fitGroup, groupTiles } from '../src/model/spatial'
import { capture, resumeDesk } from '../src/model/personal'
import { importPlan } from '../src/model/imports'
import original from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import sample from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }

const setup = () =>
  new Editor(defineWorkspace(sample), defineWorld(original), async () => {
    assert.fail('a canvas operation must not load the game')
  })
const blank: Canvas = { kind: 'canvas', children: [] }
const bare = () => defineWorkspace({ ...sample, version: 2, objects: [], layout: blank })

test('blank sheets own no tool, keep stable identities, and survive a personal profile round trip', () => {
  const e = setup()
  const game = e.game
  assert.ok(e.tab({ kind: 'new', at: 'canvas-1' }).ok)
  assert.equal(e.activeTab.id, 'canvas-2')
  assert.deepEqual(scopeOf(e, 'canvas-2'), bare())
  assert.deepEqual(scopeOf(e, 'canvas-1'), sample)
  assert.ok(e.tab({ kind: 'rename', id: 'canvas-2', title: '작업대' }).ok)
  assert.ok(e.tab({ kind: 'close', id: 'canvas-1' }).ok)
  assert.ok(e.tab({ kind: 'new', at: 'canvas-2', side: 'right', copy: true }).ok)
  assert.equal(e.workspace.objects.length, 0)
  const saved = e.exportLayout()
  assert.equal(saved.version, 3)
  assert.deepEqual(savePackage(openPackage(JSON.parse(JSON.stringify(saved)))), saved)
  const path = e.workspace.documents.world
  const state = capture(e, path, { expanded: [], width: 280, hidden: false })
  const reopened = resumeDesk(state, path, [])
  assert.deepEqual(reopened.desk.workspace, e.workspace)
  assert.deepEqual(reopened.desk.notes, e.notes)
  assert.deepEqual(reopened.selections, {})
  assert.equal(reopened.activeTab, e.activeTab.id)
  assert.throws(() => saveV1(e))
  assert.throws(() => saveWorkspaceV1(e))
  assert.throws(() => openPackage({ ...saved, version: 2 }))
  assert.equal(e.game, game)
})

test('removing the last tool leaves the original sheet and undo restores precisely that tool', () => {
  const e = setup()
  assert.ok(e.openLayout(bare()).ok)
  const saved = e.exportLayout()
  const inserted = e.addTool('profiler', [-32, 490])
  assert.ok(inserted.ok)
  assert.equal(e.workspace.version, 1)
  const first = e.exportLayout()
  assert.ok(e.layout([{ kind: 'close', id: inserted.value }]).ok)
  assert.deepEqual(e.exportLayout(), saved)
  assert.equal(e.activeTab.id, 'canvas-1')
  assert.ok(e.travelLayout('undo').ok)
  assert.deepEqual(e.exportLayout(), first)
  assert.ok(e.travelLayout('redo').ok)
  assert.deepEqual(e.exportLayout(), saved)
  assert.ok(!e.tab({ kind: 'close', id: e.activeTab.id }).ok)
  assert.ok(e.openToolTab('hierarchy').ok)
})

test('moving the only tool to another empty canvas preserves the source name, bookmark and history', () => {
  const e = setup()
  assert.ok(e.openLayout(bare()).ok)
  assert.ok(e.tab({ kind: 'rename', id: 'canvas-1', title: '작업대' }).ok)
  const spot = { name: '시작', canvas: 'canvas-1', x: 30, y: 12, scale: 2 }
  assert.ok(e.annotate({ kind: 'bookmark', spot }).ok)
  const added = e.addTool('profiler')
  assert.ok(added.ok)
  assert.ok(e.tab({ kind: 'new', at: 'canvas-1' }).ok)
  const before = e.exportLayout()
  assert.ok(e.tab({ kind: 'transfer', tool: added.value, to: 'canvas-2' }).ok)
  assert.deepEqual(
    allSheets(deckOf(e)).map((s) => s.title),
    ['작업대', '캔버스 2'],
  )
  assert.deepEqual(e.notes.bookmarks, [spot])
  assert.deepEqual(scopeOf(e, 'canvas-1'), bare())
  const to = scopeOf(e, 'canvas-2')
  assert.equal(to.objects[0].id, added.value)
  assert.deepEqual((to.layout as Canvas).children[0].position, [0, 0])
  assert.ok(e.travelLayout('undo').ok)
  assert.deepEqual(e.exportLayout(), before)
})

test('a viewport inserted into an empty sheet has an independent selection scope', () => {
  const e = setup()
  assert.ok(e.tab({ kind: 'new', at: 'canvas-1', side: 'right' }).ok)
  assert.ok(e.addTool('viewport').ok)
  const second = scopeOf(e, e.activeTab.id).objects[0]
  assert.ok(second.kind === 'viewport')
  assert.notEqual(second.selectionScope, 'scene')
  assert.ok(e.addTool('inspector').ok)
  e.select(second.selectionScope, 'east-guard')
  assert.equal(e.target('inspector-1'), 'east-guard')
  assert.equal(e.target('following'), 'west-guard')
})

test('retaining empty canvases never permits dangling references, missing tiles or empty groups', () => {
  const value = bare()
  const tile = { position: [0, 0], size: [800, 450], content: blank }
  for (const layout of [
    { kind: 'canvas', children: [tile] },
    { kind: 'tabs', active: 0, children: [] },
    { kind: 'tabs', active: 0, children: [{ kind: 'tabs', active: 0, children: [blank] }] },
    { kind: 'split', axis: 'horizontal', ratio: 0.5, children: [blank, blank] },
    { kind: 'tabs', active: 0, children: [blank, { ref: 'missing' }] },
  ])
    assert.throws(() => defineWorkspace({ ...value, layout }))
  assert.throws(() => defineWorkspace({ ...value, version: 1 }))
  assert.throws(() => defineWorkspace({ ...value, objects: sample.objects }))
  assert.throws(() =>
    defineWorkspace({ ...value, layout: { kind: 'tabs', active: 1, children: [blank] } }),
  )
  assert.deepEqual(canvasBounds(blank), { left: 0, top: 0, width: 0, height: 0 })
  for (const fitter of [fit, fitGroup]) assert.deepEqual(fitter(blank, [0, 0]), { x: 0, y: 0, scale: 1 })
  for (const mode of ['canvas', 'tabs', 'split'] as const)
    assert.deepEqual(changeWorkspace(value, [arrange(value, mode)]), value)
})

test('nested insertion uses board coordinates and rejects a stale or non-board path', () => {
  const e = setup()
  const grouped = groupTiles(e.workspace.layout as Canvas, [0, 1])
  assert.ok(e.layout([{ kind: 'layout', layout: grouped }]).ok)
  const before = e.exportLayout()
  const next = addInSheet(e, 'canvas-1', 'profiler', 'stats', [640, -24], 1, [0])
  const root = next.workspace.layout as Canvas
  assert.equal(root.children.length, 1)
  const sub = root.children[0].content as Canvas
  assert.deepEqual(sub.children.at(-1)?.position, [640, -24])
  assert.deepEqual(sub.children.at(-1)?.content, { ref: 'stats' })
  assert.deepEqual(openPackage(savePackage(next)), next)
  for (const path of [[0, 0], [10], [-1]]) {
    assert.throws(() => addInSheet(e, 'canvas-1', 'profiler', 'stats', [0, 0], 1, path))
    assert.deepEqual(e.exportLayout(), before)
  }
})

test('merging into an empty canvas does not shift source positions', () => {
  const e = setup()
  assert.ok(e.openLayout(bare()).ok)
  const merged = importPlan(e, sample, { mode: 'merge', prefix: '', pins: {} })
  assert.ok(merged.ok)
  assert.deepEqual(merged.value.workspace, sample)
})
