import test from 'node:test'
import assert from 'node:assert/strict'
import { defineWorld, type World } from '../../../src/engine/world'
import { defineWorkspace } from '../src/model/workspace'
import { Editor } from '../src/model/editor'
import { replay, readCommands } from '../src/model/commands'
import source from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import initial from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }

const setup = (install: (world: World) => Promise<void> = async () => {}) =>
  new Editor(defineWorkspace(initial), defineWorld(source), install)
const base = { game: 0, layout: 0, document: initial.documents.world }
const steps = [
  { id: 'new', kind: 'tool.add', tool: 'hierarchy', as: 'tree', position: [200, -490] },
  {
    id: 'dock',
    kind: 'workspace.edit',
    requires: ['new'],
    changes: [{ kind: 'dock', id: 'tree', to: 'view', side: 'left', ratio: 0.26 }],
  },
  {
    id: 'east',
    kind: 'game.edit',
    change: {
      kind: 'field',
      document: 'world',
      revision: 0,
      id: 'east-guard',
      property: 'height',
      unit: 'm',
      value: 510,
    },
  },
  {
    id: 'west',
    kind: 'game.edit',
    change: {
      kind: 'field',
      document: 'world',
      revision: 0,
      id: 'west-guard',
      property: 'height',
      unit: 'm',
      value: 530,
    },
  },
]
const proposal = { kind: 'everlight.commands', id: 'review-1', version: 1, base, steps }
const full = { workspace: true, game: true }
const heights = (e: Editor) =>
  e.game.world.architecture.features.flatMap((f) => (f.kind === 'spire' ? [f.height] : []))
function approved(e: Editor) {
  const result = e.review(structuredClone(proposal), full)
  assert.ok(result.ok)
  return result.value
}
test('a human layout can be replayed with workspace-only authority in a new editor', async () => {
  const e = setup(),
    other = setup()
  e.addTool('declaration')
  e.layout([{ kind: 'dock', id: 'declaration-1', to: 'pinned', side: 'tab' }])
  e.annotate({ kind: 'bookmark', spot: { name: '처음', x: 30, y: 18, scale: 1.3 } })
  e.input('pinned', 'height', '515')
  const data = JSON.parse(JSON.stringify(replay(e)))
  assert.ok(!JSON.stringify(data).includes('515'))
  const review = other.review(data, { workspace: true, game: false })
  assert.ok(review.ok)
  assert.ok(review.value.effects.length)
  assert.ok((await other.applyReview(review.value)).ok)
  assert.deepEqual(other.exportLayout(), e.exportLayout())
  assert.equal(other.game.revision, 0)
  assert.ok((await other.travelGroup('undo')).ok)
  assert.deepEqual(other.workspace, initial)
  assert.equal(other.history.peek('undo'), undefined)
})
test('authority comes from the host, dependencies and selection are checked before all writes', async () => {
  const e = setup()
  assert.ok(!e.review(proposal, { workspace: true, game: false }).ok)
  assert.ok(!e.review(proposal, { workspace: false, game: true }).ok)
  assert.ok(!e.review({ ...proposal, permissions: full }, full).ok)
  assert.ok(!e.review(proposal, full, ['dock']).ok)
  assert.ok(!e.review(proposal, full, []).ok)
  assert.ok(!e.review(proposal, full, ['missing']).ok)
  for (const list of [
    [steps[0], steps[0]],
    [{ ...steps[0], requires: ['new'] }],
    [{ kind: 'run.shell', id: 'local' }],
  ]) {
    assert.ok(!readCommands({ ...proposal, steps: list }).ok)
  }
  assert.equal(e.events.length, 0)
  const receipt = e.review(proposal, { workspace: false, game: true }, ['east'])
  assert.ok(receipt.ok)
  assert.deepEqual(heights(e), [470, 470])
  assert.ok(
    receipt.value.effects.some(
      (item) => item.path.at(-1) === 'height' && item.before === '470' && item.after === '510',
    ),
  )
  assert.ok(!(await e.applyReview(structuredClone(receipt.value))).ok)
  assert.ok((await e.applyReview(receipt.value)).ok)
  assert.deepEqual(heights(e), [510, 470])
  assert.equal(e.layoutRevision, 0)
  assert.ok(!(await e.applyReview(receipt.value)).ok)
})
test('one approved group changes both histories together and supports recovery and independent undo', async () => {
  let installs = 0
  const e = setup(async () => {
    installs++
  })
  const receipt = approved(e)
  assert.equal(installs, 0)
  assert.ok((await e.applyReview(receipt)).ok)
  assert.equal(installs, 1)
  assert.deepEqual(heights(e), [510, 530])
  assert.equal(e.kind('tree'), 'hierarchy')
  const after = e.exportLayout()
  assert.equal(e.layoutRevision, 1)
  assert.ok((await e.travelGroup('undo')).ok)
  assert.equal(installs, 2)
  assert.deepEqual(heights(e), [470, 470])
  assert.deepEqual(e.workspace, initial)
  assert.ok((await e.travelGroup('redo')).ok)
  assert.equal(installs, 3)
  assert.deepEqual(e.exportLayout(), after)
  assert.ok(e.travelLayout('undo').ok)
  assert.deepEqual(heights(e), [510, 530])
  assert.ok(!e.canGroup('undo'))
  assert.ok((await e.travelGame('undo')).ok)
  assert.deepEqual(heights(e), [470, 470])
})
test('a stale, cancelled, or changed proposal cannot consume an edit or a draft', async () => {
  const e = setup()
  const cancelled = approved(e)
  e.cancelReview(cancelled)
  assert.ok(!(await e.applyReview(cancelled)).ok)
  const stale = approved(e)
  e.layout([{ kind: 'place', id: 'view', position: [8, 8] }])
  assert.ok(!(await e.applyReview(stale)).ok)
  assert.equal(e.error?.code, 'revision.conflict')
  assert.equal(e.game.revision, 0)
  const other = setup()
  const removing = other.review(
    {
      ...proposal,
      steps: [{ id: 'close', kind: 'workspace.edit', changes: [{ kind: 'close', id: 'pinned' }] }],
    },
    full,
  )
  assert.ok(removing.ok)
  other.input('pinned', 'height', '511')
  assert.ok(!(await other.applyReview(removing.value)).ok)
  assert.equal(other.drafts.get('pinned')?.text, '511')
  assert.deepEqual(other.workspace, initial)
  const changed = structuredClone(proposal)
  const frozen = other.review(changed, full)
  assert.ok(frozen.ok)
  changed.steps[2].change!.value = 930
  assert.ok((await other.applyReview(frozen.value)).ok)
  assert.deepEqual(heights(other), [510, 530])
})
test('pending and failed installations leave the desk, game, drafts and histories at one coherent version', async () => {
  let release!: () => void
  const waiting = new Promise<void>((resolve) => {
    release = resolve
  })
  const e = setup(async () => {
    await waiting
    throw Error('test renderer declined')
  })
  const result = e.applyReview(approved(e))
  assert.ok(e.busy)
  assert.deepEqual(e.workspace, initial)
  assert.ok(!e.layout([{ kind: 'place', id: 'view', position: [8, 8] }]).ok)
  assert.ok(!(await e.edit([])).ok)
  release()
  assert.ok(!(await result).ok)
  assert.deepEqual(e.workspace, initial)
  assert.equal(e.history.peek('undo'), undefined)
  assert.ok(!e.canLayout('undo'))
  assert.ok(!e.canGroup('undo'))
  assert.equal(e.game.revision, 0)
  assert.equal(e.layoutRevision, 0)
})
test('semantic no-ops never increment a revision or a history because key order changed', async () => {
  const e = setup()
  const data = replay(e)
  const review = e.review(data, { game: false, workspace: true })
  assert.ok(review.ok)
  assert.deepEqual(review.value.effects, [])
  assert.ok((await e.applyReview(review.value)).ok)
  assert.equal(e.layoutRevision, 0)
  assert.ok(!e.canLayout('undo'))
  assert.equal(e.game.revision, 0)
  assert.ok(!e.canGroup('undo'))
  assert.ok(e.layout([{ kind: 'activate', id: 'view' }]).ok)
  assert.equal(e.layoutRevision, 0)
})
