import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defineWorld } from '../../engine/src/world'
import { defineWorkspace } from '../src/model/workspace'
import { Editor } from '../src/model/editor'
import {
  capture,
  exchange,
  receive,
  mergeExchange,
  sharedWorkspace,
  allDocuments,
} from '../src/model/share'
import { personal, restorePreferences } from '../src/model/preferences'
import source from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import initial from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
const setup = () => new Editor(defineWorkspace(initial), defineWorld(source), async () => {})
const field = async (e: Editor, id: string, height: string) => {
  e.input(id, 'height', height)
  assert.ok((await e.commit(id)).ok)
}
const pair = (e: Editor) =>
  e.game.world.architecture.features.flatMap((t) => (t.kind === 'spire' ? [t.height] : []))
test('private settings, drafts, selections, execution and game data do not enter a layout exchange', async () => {
  const e = setup(),
    start = capture(e)
  await field(e, 'pinned', '510')
  e.input('following', 'height', '536')
  e.select('scene', 'east-guard')
  e.addTool('rules')
  const packet = exchange(start, e, sharedWorkspace)
  const raw = JSON.stringify(packet)
  assert.deepEqual(Object.keys(packet).sort(), ['document', 'kind', 'version', 'workspace'])
  assert.deepEqual(packet.workspace, { before: initial, after: e.exportLayout() })
  assert.equal(packet.game, undefined)
  for (const privateValue of [
    '"height":510',
    '"536"',
    '"selections"',
    'miniMap',
    'simulation',
    'drafts',
    'personal',
  ])
    assert.ok(!raw.includes(privateValue))
  assert.ok(receive(JSON.parse(raw)).ok)
  assert.ok(!receive({ ...packet, personal }).ok)
  assert.ok(!restorePreferences(packet).ok)
  assert.deepEqual(restorePreferences(personal), { ok: true, value: personal })
  assert.ok(!restorePreferences({ ...personal, snap: 'true' }).ok)
})
test('different feature IDs merge on the common ancestor with independent optional areas', async () => {
  const alice = setup(),
    bob = setup(),
    base = capture(alice)
  await field(alice, 'pinned', '510')
  alice.addTool('hierarchy')
  await field(bob, 'following', '530')
  const packet = exchange(base, alice, allDocuments)
  const merged = mergeExchange(bob, packet, allDocuments, {})
  assert.ok(merged.ok && merged.value.proposal)
  assert.deepEqual(merged.value.conflicts, [])
  const review = bob.review(merged.value.proposal, allDocuments)
  assert.ok(review.ok)
  assert.ok((await bob.applyReview(review.value)).ok)
  assert.deepEqual(pair(bob), [510, 530])
  assert.equal(bob.workspace.objects.length, 4)
  await bob.travelGroup('undo')
  assert.deepEqual(pair(bob), [470, 530])
  assert.equal(bob.workspace.objects.length, 3)
  const onlyDesk = mergeExchange(bob, packet, sharedWorkspace, {})
  assert.ok(onlyDesk.ok && onlyDesk.value.proposal)
  const ticket = bob.review(onlyDesk.value.proposal, sharedWorkspace)
  assert.ok(ticket.ok)
  assert.ok((await bob.applyReview(ticket.value)).ok)
  assert.deepEqual(pair(bob), [470, 530])
  assert.equal(bob.workspace.objects.length, 4)
})
test('same property, delete versus edit, and different project each require a decision', async () => {
  const a = setup(),
    b = setup(),
    base = capture(a)
  await field(a, 'pinned', '510')
  await field(b, 'pinned', '520')
  const packet = exchange(base, a, allDocuments)
  const local = mergeExchange(b, packet, allDocuments, {})
  assert.ok(local.ok)
  assert.equal(local.value.proposal, undefined)
  const [dispute] = local.value.conflicts
  assert.deepEqual(dispute.path, ['game', 'architecture', 'features', 'east-guard', 'height'])
  assert.deepEqual([dispute.before, dispute.local, dispute.incoming], ['470', '520', '510'])
  const merged = mergeExchange(b, packet, allDocuments, { [dispute.key]: 'incoming' })
  assert.ok(merged.ok && merged.value.proposal)
  const approval = b.review(merged.value.proposal, allDocuments)
  assert.ok(approval.ok)
  assert.ok((await b.applyReview(approval.value)).ok)
  assert.deepEqual(pair(b), [510, 470])
  await a.edit([{ kind: 'remove', id: 'east-guard', document: 'world', revision: 1 }])
  const removed = mergeExchange(b, exchange(base, a, allDocuments), allDocuments, {})
  assert.ok(removed.ok)
  assert.equal(removed.value.conflicts[0].path.at(-1), 'east-guard')
  assert.equal(removed.value.proposal, undefined)
  assert.ok(!mergeExchange(b, { ...packet, document: 'other' }, allDocuments, {}).ok)
  assert.deepEqual(pair(b), [510, 470])
})

import { scopeOf, allSheets, deckOf } from '../src/model/canvases'
const peers = () => {
  const a = setup(),
    b = setup()
  a.tab({ kind: 'new', at: 'canvas-1', side: 'right' })
  assert.ok(a.addTool('viewport').ok)
  assert.ok(b.openLayout(a.exportLayout()).ok)
  return { a, b, base: capture(a) }
}
test('merging independent group edits respects canvas IDs even after a group reorder', async () => {
  const { a, b, base } = peers()
  a.layout([{ kind: 'place', id: 'view', position: [48, 24] }], 'canvas-1')
  a.tab({ kind: 'rename', id: 'canvas-1', title: '건물' })
  b.layout([{ kind: 'place', id: 'viewport-1', position: [-80, 40] }], 'canvas-2')
  b.tab({ kind: 'move', id: 'canvas-2', to: 'canvas-1', side: 'left' })
  const before = b.exportLayout()
  const changes = exchange(base, a, sharedWorkspace)
  const result = mergeExchange(b, changes, sharedWorkspace, {})
  assert.ok(result.ok && result.value.proposal)
  assert.deepEqual(result.value.conflicts, [])
  const approval = b.review(result.value.proposal, sharedWorkspace)
  assert.ok(approval.ok)
  assert.ok((await b.applyReview(approval.value)).ok)
  assert.deepEqual(scopeOf(b, 'canvas-1'), scopeOf(a, 'canvas-1'))
  assert.deepEqual(
    allSheets(deckOf(b)).map((s) => s.title),
    ['캔버스 2', '건물'],
  )
  const page = scopeOf(b, 'canvas-2').layout
  assert.ok('kind' in page && page.kind === 'canvas')
  assert.deepEqual(page.children[0].position, [-80, 40])
  assert.ok((await b.travelGroup('undo')).ok)
  assert.deepEqual(b.exportLayout(), before)
})
test('distinct tool additions to different canvases compose; the same canvas has a single coherent ownership choice', async () => {
  for (const together of [false, true]) {
    const { a, b, base } = peers()
    a.focusTab('canvas-1')
    a.addTool('terrain')
    b.focusTab(together ? 'canvas-1' : 'canvas-2')
    b.addTool('assets')
    const packet = exchange(base, a, sharedWorkspace)
    const result = mergeExchange(b, packet, sharedWorkspace, {})
    assert.ok(result.ok)
    assert.equal(result.value.conflicts.length, together ? 1 : 0)
    if (!together) {
      const action = b.review(result.value.proposal!, sharedWorkspace)
      assert.ok(action.ok)
      assert.ok((await b.applyReview(action.value)).ok)
      assert.ok(scopeOf(b, 'canvas-1').objects.some((t) => t.id === 'terrain-1'))
      assert.ok(scopeOf(b, 'canvas-2').objects.some((t) => t.id === 'assets-1'))
      assert.equal(b.notes.tools.length, 2)
    } else {
      const conflict = result.value.conflicts[0]
      assert.deepEqual(conflict.path, ['workspace', 'tabs', 'canvas-1', 'contents'])
      assert.match(conflict.summary!.local, /에셋 · 재질/)
      assert.match(conflict.summary!.incoming, /지형 · 조명/)
      for (const side of ['local', 'incoming'] as const) {
        const choice = mergeExchange(b, packet, sharedWorkspace, { [conflict.key]: side })
        assert.ok(choice.ok && choice.value.proposal, JSON.stringify(choice))
        const step = choice.value.proposal.steps[0]
        assert.ok(step.kind === 'workspace.open')
        assert.deepEqual(step.package, (side === 'local' ? b : a).exportLayout())
      }
    }
  }
})
test('concurrent structural changes with conflicting tool IDs ask for a whole composition, with both alternatives valid', () => {
  const { a, b, base } = peers()
  a.focusTab('canvas-1')
  a.addTool('terrain')
  b.focusTab('canvas-2')
  b.addTool('terrain')
  const packet = exchange(base, a, sharedWorkspace)
  const result = mergeExchange(b, packet, sharedWorkspace, {})
  assert.ok(result.ok)
  const conflict = result.value.conflicts[0]
  assert.deepEqual(conflict.path, ['workspace', 'composition'])
  for (const side of ['incoming', 'local'] as const) {
    const resolved = mergeExchange(b, packet, sharedWorkspace, { [conflict.key]: side })
    assert.ok(resolved.ok && resolved.value.proposal)
    assert.ok(b.review(resolved.value.proposal, sharedWorkspace).ok)
  }
})
