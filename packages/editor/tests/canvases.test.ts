import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Editor } from '../src/model/editor'
import { defineWorld } from '../../engine/src/world'
import { defineWorkspace, refs } from '../src/model/workspace'
import { allSheets, visibleSheets, deckOf, pageFor, scopeOf, changeTabs } from '../src/model/canvases'
import original from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import sample from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
const setup = () =>
  new Editor(defineWorkspace(sample), defineWorld(original), async () => {
    assert.fail('layout does not install a game')
  })
test('initial canvas groups resolve all selection scopes just like opening the same layout later', () => {
  const source = setup()
  assert.ok(source.tab({ kind: 'new', at: 'canvas-1', copy: true, side: 'right' }).ok)
  const opened = new Editor(source.workspace, source.game.world, async () => {}, undefined, source.notes)
  assert.deepEqual(opened.selections, source.selections)
  assert.equal(opened.layoutRevision, 0)
  assert.equal(opened.canLayout('undo'), false)
  const second = opened.workspace.objects.find((t) => t.kind === 'viewport' && t.id !== 'view')
  assert.ok(second?.kind === 'viewport')
  opened.select(second.selectionScope, 'east-guard')
  assert.equal(opened.target('following'), 'west-guard')
  assert.ok(opened.tab({ kind: 'join', id: 'canvas-2' }).ok)
  assert.equal(opened.selections['world/' + second.selectionScope], 'east-guard')
})
test('plain layouts remain byte-equivalent until creating or renaming canvas tabs', () => {
  const e = setup()
  assert.deepEqual(e.exportLayout(), sample)
  assert.deepEqual(
    allSheets(deckOf(e)).map((t) => t.id),
    ['canvas-1'],
  )
  assert.ok(e.tab({ kind: 'new', at: 'canvas-1' }).ok)
  assert.equal(e.activeTab.id, 'canvas-2')
  assert.deepEqual(e.workspace.objects, sample.objects)
  assert.deepEqual(e.activeTab.layout, { kind: 'canvas', children: [] })
  assert.equal(e.layoutRevision, 1)
  assert.ok(e.tab({ kind: 'rename', id: 'canvas-2', title: '요새' }).ok)
  assert.ok(e.tab({ kind: 'new', at: 'canvas-2' }).ok)
  assert.ok(e.tab({ kind: 'move', id: 'canvas-3', to: 'canvas-1', side: 'before' }).ok)
  assert.deepEqual(
    allSheets(deckOf(e)).map((t) => t.title),
    ['캔버스 3', '캔버스 1', '요새'],
  )
  assert.ok(e.tab({ kind: 'move', id: 'canvas-1', to: 'canvas-2', side: 'right' }).ok)
  assert.equal(visibleSheets(deckOf(e)).length, 2)
  assert.ok(e.tab({ kind: 'move', id: 'canvas-3', to: 'canvas-1', side: 'bottom' }).ok)
  assert.equal(visibleSheets(deckOf(e)).length, 3)
  const saved = structuredClone(e.exportLayout())
  const fresh = setup()
  assert.ok(fresh.openLayout(saved).ok)
  assert.deepEqual(fresh.exportLayout(), saved)
  assert.deepEqual(defineWorkspace(fresh.workspace), e.workspace)
  assert.equal(fresh.game.revision, 0)
  assert.ok(fresh.tab({ kind: 'join', id: 'canvas-3' }).ok)
  assert.equal(fresh.activeTab.id, 'canvas-3')
  assert.equal(visibleSheets(deckOf(fresh)).length, 1)
  assert.ok(fresh.travelLayout('undo').ok)
  assert.deepEqual(fresh.exportLayout(), saved)
  assert.ok(fresh.travelLayout('redo').ok)
  assert.equal(visibleSheets(deckOf(fresh)).length, 1)
})
test('edits stay local, closing a canvas with a draft fails, and a copy uses distinct tool and scope IDs', () => {
  const e = setup()
  e.addTool('terrain')
  e.input('following', 'height', '562')
  assert.ok(e.tab({ kind: 'new', at: 'canvas-1', copy: true }).ok)
  const clone = e.activeTab
  const source = scopeOf(e, 'canvas-1'),
    other = scopeOf(e, clone.id)
  assert.equal(other.objects.length, source.objects.length)
  assert.equal(
    refs(source.layout).some((id) => refs(other.layout).includes(id)),
    false,
  )
  assert.ok(other.objects.some((t) => e.kind(t.id) === 'terrain'))
  const view = other.objects.find((t) => t.kind === 'viewport')!
  assert.notEqual(view.selectionScope, 'scene')
  const linked = other.objects.find((t) => t.kind === 'inspector' && t.target.kind === 'selection')!
  e.select(view.selectionScope, 'east-guard')
  assert.equal(e.target('following'), 'west-guard')
  assert.equal(e.target(linked.id), 'east-guard')
  assert.ok(!e.drafts.has(linked.id))
  assert.equal(pageFor(e, view.id).id, clone.id)
  assert.ok(e.addTool('assets').ok)
  assert.deepEqual(scopeOf(e, 'canvas-1'), source)
  assert.ok(!e.tab({ kind: 'close', id: 'canvas-1' }).ok)
  assert.equal(e.error?.code, 'draft.pending')
  assert.equal(e.drafts.get('following')?.text, '562')
  e.discard('following')
  assert.ok(e.tab({ kind: 'close', id: clone.id }).ok)
  assert.deepEqual(e.workspace, source)
  assert.equal(e.notes.tools.length, 1)
  assert.ok(!e.tab({ kind: 'close', id: 'canvas-1' }).ok)
})
test('navigation never consumes layout undo and invalid tab metadata cannot replace a good desk', () => {
  const e = setup()
  e.tab({ kind: 'new', at: 'canvas-1' })
  e.tab({ kind: 'select', id: 'canvas-1' })
  assert.equal(e.activeTab.id, 'canvas-1')
  const original = e.exportLayout()
  assert.ok('notes' in original)
  const invalid = structuredClone(original)
  invalid.notes.tabs![0].id = 'canvas-2'
  assert.ok(!e.openLayout(invalid).ok)
  assert.ok(!e.tab({ kind: 'rename', id: 'canvas-1', title: ' ' }).ok)
  assert.ok(!e.tab({ kind: 'move', id: 'canvas-1', to: 'missing', side: 'left' }).ok)
  assert.deepEqual(e.exportLayout(), original)
  assert.ok(e.travelLayout('undo').ok)
  assert.deepEqual(e.workspace, sample)
  assert.ok(e.travelLayout('redo').ok)
  assert.deepEqual(e.exportLayout(), original)
  const raw = setup()
  assert.ok(raw.openLayout(e.workspace).ok)
  assert.equal(allSheets(deckOf(raw)).length, 2)
  const changed = changeTabs(raw, { kind: 'close', id: 'canvas-2' })
  assert.deepEqual(changed.desk.workspace, sample)
})

import { baseOf } from '../src/model/commands'
import { importPlan } from '../src/model/imports'
import { openPackage, savePackage } from '../src/model/package'

test('a reviewed command targets a named canvas, and ambiguous steps cannot leak to the visible tab', async () => {
  const e = setup()
  const base = baseOf(e)
  const permissions = { workspace: true, game: false }
  const batch = {
    kind: 'everlight.commands',
    version: 1,
    id: 'west',
    base,
    steps: [
      { id: 'new', kind: 'workspace.tab', action: { kind: 'new', at: 'canvas-1', side: 'right' } },
      {
        id: 'props',
        kind: 'tool.add',
        as: 'far',
        tool: 'terrain',
        canvas: 'canvas-2',
        requires: ['new'],
      },
      {
        id: 'position',
        kind: 'workspace.edit',
        canvas: 'canvas-2',
        requires: ['props'],
        changes: [{ kind: 'place', id: 'far', position: [55, 28] }],
      },
      {
        id: 'label',
        kind: 'workspace.tab',
        action: { kind: 'rename', id: 'canvas-2', title: '서쪽' },
        requires: ['new'],
      },
    ],
  }
  const preview = e.review(batch, permissions)
  assert.ok(preview.ok, JSON.stringify(preview))
  assert.deepEqual(e.exportLayout(), sample)
  assert.ok((await e.applyReview(preview.value)).ok)
  assert.deepEqual(scopeOf(e, 'canvas-1'), sample)
  const second = scopeOf(e, 'canvas-2')
  assert.equal(e.kind('far'), 'terrain')
  assert.ok('kind' in second.layout && second.layout.kind === 'canvas')
  assert.deepEqual(
    second.layout.children.map((t) => t.position),
    [[55, 28]],
  )
  assert.equal(visibleSheets(deckOf(e))[1].title, '서쪽')
  for (const step of [batch.steps[1], batch.steps[2]]) {
    const { canvas, requires, ...ambiguous } = step
    const review = e.review({ ...batch, base: baseOf(e), steps: [ambiguous] }, permissions)
    assert.ok(!review.ok)
    assert.equal(review.error.code, 'canvas.ambiguous')
  }
  assert.ok(e.canGroup('undo'))
  assert.ok((await e.travelGroup('undo')).ok)
  assert.deepEqual(e.exportLayout(), sample)
})
test('merging packages keeps both canvas trees, bookmarks and selection scopes independent', () => {
  const e = setup()
  const foreign = setup()
  const spot = { name: '정면', x: 10, y: 22, scale: 1, scaleY: 1.35 }
  for (const state of [e, foreign]) {
    assert.ok(state.annotate({ kind: 'bookmark', spot }).ok)
    assert.ok(state.tab({ kind: 'new', at: 'canvas-1', side: 'bottom' }).ok)
    assert.ok(state.annotate({ kind: 'bookmark', spot: { ...spot, canvas: 'canvas-2' } }).ok)
  }
  const initial = structuredClone(e.exportLayout())
  const result = importPlan(e, foreign.exportLayout(), { mode: 'merge', prefix: 'aux', pins: {} })
  assert.ok(result.ok, JSON.stringify(result))
  const desk = result.value
  assert.deepEqual(openPackage(savePackage(desk)), desk)
  assert.equal(visibleSheets(deckOf(desk)).length, 4)
  assert.deepEqual(
    allSheets(deckOf(desk)).map((t) => t.id),
    ['canvas-1', 'canvas-2', 'aux-canvas-1', 'aux-canvas-2'],
  )
  assert.deepEqual(scopeOf(desk, 'canvas-1'), sample)
  assert.deepEqual(
    desk.notes.bookmarks.map((b) => b.canvas),
    [undefined, 'canvas-2', 'aux-canvas-1', 'aux-canvas-2'],
  )
  assert.deepEqual(desk.notes.bookmarks[2], { ...spot, canvas: 'aux-canvas-1' })
  assert.deepEqual(e.exportLayout(), initial)
  assert.ok(e.openLayout(savePackage(desk)).ok)
  assert.ok(e.annotate({ kind: 'forget', name: spot.name, canvas: 'canvas-2' }).ok)
  assert.equal(e.notes.bookmarks.length, 3)
  assert.equal(e.notes.bookmarks[0].name, spot.name)
  assert.ok(e.travelLayout('undo').ok)
  assert.deepEqual(e.exportLayout(), savePackage(desk))
})
test('adding flat packages to a group and vice versa never collapses tabs', () => {
  const e = setup(),
    grouped = setup()
  grouped.tab({ kind: 'new', at: 'canvas-1' })
  grouped.tab({ kind: 'rename', id: 'canvas-2', title: '설경' })
  const options = { mode: 'merge' as const, prefix: 'remote', pins: {} }
  const pair = [
    [grouped, e],
    [e, grouped],
  ] as const
  for (const [base, source] of pair) {
    const next = importPlan(base, source.exportLayout(), options)
    assert.ok(next.ok, JSON.stringify(next))
    assert.equal(allSheets(deckOf(next.value)).length, 3)
    assert.equal(visibleSheets(deckOf(next.value)).length, 2)
    assert.deepEqual(openPackage(savePackage(next.value)), next.value)
  }
  const replace = importPlan(e, grouped.exportLayout(), { ...options, mode: 'replace' })
  assert.ok(replace.ok)
  assert.equal(allSheets(deckOf(replace.value))[1].title, '설경')
})

test('a single-tool tab keeps its original ID, draft and placement history when moved back to a canvas', () => {
  const e = setup()
  e.input('pinned', 'height', '542')
  assert.ok(e.tab({ kind: 'transfer', tool: 'pinned', title: '동쪽' }).ok)
  assert.deepEqual(e.activeTab.layout, { ref: 'pinned' })
  assert.equal(e.activeTab.title, '동쪽')
  assert.equal(e.target('pinned'), 'east-guard')
  assert.ok(e.hasPending('pinned'))
  assert.ok(!e.tab({ kind: 'close', id: e.activeTab.id }).ok)
  assert.equal(e.error?.code, 'draft.pending')
  const separated = e.exportLayout()
  assert.ok(
    e.tab({ kind: 'transfer', tool: 'pinned', to: 'canvas-1', dock: { to: 'view', side: 'right' } }).ok,
  )
  assert.equal(allSheets(deckOf(e)).length, 2)
  assert.deepEqual(scopeOf(e, 'canvas-2').layout, { kind: 'canvas', children: [] })
  assert.equal(allSheets(deckOf(e))[1].title, '동쪽')
  assert.equal(e.drafts.get('pinned')?.text, '542')
  assert.deepEqual(e.workspace.objects, sample.objects)
  assert.ok(e.travelLayout('undo').ok)
  assert.deepEqual(e.exportLayout(), separated)
  assert.ok(e.travelLayout('undo').ok)
  assert.deepEqual(e.exportLayout(), sample)
  assert.ok(e.travelLayout('redo').ok)
  assert.deepEqual(e.exportLayout(), separated)
})
test('cross-canvas transfers expose dependencies and never silently rebind a selection', () => {
  const e = setup()
  assert.ok(!e.tab({ kind: 'transfer', tool: 'view', title: '시점' }).ok)
  assert.equal(e.error?.code, 'canvas.provider')
  assert.ok(!e.tab({ kind: 'transfer', tool: 'following', title: '추적' }).ok)
  assert.equal(e.error?.code, 'canvas.binding')
  assert.deepEqual(e.exportLayout(), sample)
  assert.ok(e.tab({ kind: 'transfer', tool: 'following', title: '서쪽', pin: 'west-guard' }).ok)
  e.select('scene', 'east-guard')
  assert.equal(e.target('following'), 'west-guard')
  assert.ok(e.tab({ kind: 'transfer', tool: 'view', title: '시점' }).ok)
  assert.deepEqual(e.activeTab.layout, { ref: 'view' })
  assert.ok(e.tab({ kind: 'transfer', tool: 'view', to: 'canvas-1' }).ok)
  assert.equal(pageFor(e, 'view').id, 'canvas-1')
  assert.equal(e.workspace.objects.length, 3)
  const before = e.exportLayout()
  assert.ok(!e.tab({ kind: 'transfer', tool: 'pinned', to: 'missing' }).ok)
  assert.ok(
    !e.tab({ kind: 'transfer', tool: 'pinned', to: 'canvas-2', dock: { to: 'view', side: 'bottom' } })
      .ok,
  )
  assert.deepEqual(e.exportLayout(), before)
})
test('copy a camera as a new editor tab with its own instance, then transfer a follower into its scope', () => {
  const e = setup()
  assert.ok(e.tab({ kind: 'transfer', tool: 'view', title: '비교', copy: true }).ok)
  assert.deepEqual(e.activeTab.layout, { ref: 'viewport-1' })
  const other = scopeOf(e, 'canvas-2').objects[0]
  assert.ok(other.kind === 'viewport')
  assert.notEqual(other.selectionScope, 'scene')
  e.select(other.selectionScope, 'east-guard')
  assert.ok(
    e.tab({ kind: 'transfer', tool: 'following', to: 'canvas-2', follow: other.selectionScope }).ok,
  )
  assert.equal(e.target('following'), 'east-guard')
  assert.deepEqual(refs(scopeOf(e, 'canvas-1').layout), ['view', 'pinned'])
  assert.deepEqual(refs(scopeOf(e, 'canvas-2').layout), ['viewport-1', 'following'])
  const current = e.exportLayout()
  const another = setup()
  assert.ok(another.openLayout(current).ok)
  assert.deepEqual(another.exportLayout(), current)
})

test('a newly opened tool tab is one layout change and its hierarchy selects independently', async () => {
  const e = new Editor(defineWorkspace(sample), defineWorld(original), async () => {})
  const opened = e.openToolTab('hierarchy')
  assert.ok(opened.ok)
  const id = opened.value
  assert.equal(e.layoutRevision, 1)
  assert.deepEqual(e.activeTab.layout, { ref: id })
  assert.deepEqual(scopeOf(e, 'canvas-1'), sample)
  assert.equal(e.target(id), 'west-guard')
  e.chooseFeature(id, 'east-guard')
  assert.equal(e.target(id), 'east-guard')
  assert.equal(e.target('following'), 'west-guard')
  e.beginCopy(id)
  assert.ok((await e.commitCopy(id)).ok)
  assert.equal(e.target(id), 'east-guard-copy')
  assert.equal(e.target('following'), 'west-guard')
  const other = setup()
  other.openToolTab('terrain')
  assert.ok(other.travelLayout('undo').ok)
  assert.deepEqual(other.exportLayout(), sample)
  assert.ok(other.travelLayout('redo').ok)
  assert.equal(other.kind('terrain-1'), 'terrain')
})
test('fresh viewport tabs own their selection and a named direct-tool command is replayable', () => {
  const e = setup()
  const view = e.openToolTab('viewport')
  assert.ok(view.ok)
  const slot = e.workspace.objects.find((f) => f.id === view.value)!
  assert.ok(slot.kind === 'viewport')
  assert.notEqual(slot.selectionScope, 'scene')
  assert.ok(
    e.tab({ kind: 'open', at: e.activeTab.id, tool: 'inspector', as: 'right-hand', pin: 'east-guard' })
      .ok,
  )
  assert.equal(e.target('right-hand'), 'east-guard')
  assert.deepEqual(e.activeTab.layout, { ref: 'right-hand' })
  const saved = e.exportLayout()
  assert.ok(
    !e.tab({ kind: 'open', at: e.activeTab.id, tool: 'inspector', as: 'view', pin: 'east-guard' }).ok,
  )
  assert.deepEqual(e.exportLayout(), saved)
})
