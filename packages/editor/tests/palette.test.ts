import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defineWorld } from '../../../src/engine/world'
import { defineWorkspace, arrange } from '../src/model/workspace'
import { Editor } from '../src/model/editor'
import { quickChoices, splitCommand } from '../src/model/palette'
import { deckOf, displayDeck } from '../src/model/canvases'
import { baseOf } from '../src/model/commands'
import sample from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
import source from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
const setup = () => new Editor(defineWorkspace(sample), defineWorld(source), async () => {})
test('compact and maximized views project visible tabs without modifying the saved split', () => {
  const e = setup()
  const choices = (query: string, view: 'all' | 'compact' | 'maximized') =>
    quickChoices(
      e,
      '>' + query,
      (id) => id,
      () => false,
      view,
    )
  assert.equal(choices('그룹 최대화', 'all').length, 0)
  e.tab({ kind: 'new', at: 'canvas-1', side: 'right' })
  e.tab({ kind: 'new', at: 'canvas-2' })
  const tree = deckOf(e)
  const original = structuredClone(tree)
  assert.equal(displayDeck(tree, 'canvas-3', 'all'), tree)
  const compact = displayDeck(tree, 'canvas-3', 'compact')
  const large = displayDeck(tree, 'canvas-3', 'maximized')
  assert.ok(compact.kind === 'tabs' && large.kind === 'tabs')
  assert.equal(compact.active, 2)
  assert.equal(large.active, 1)
  assert.equal(large.children[0].id, 'canvas-2')
  assert.equal(choices('그룹 최대화', 'all').length, 1)
  assert.equal(choices('그룹 최대화', 'compact').length, 0)
  assert.equal(choices('그룹 복원', 'maximized').length, 1)
  assert.deepEqual(tree, original)
})
test('palette lookup normalizes Korean spacing, exact tab IDs and tool terms with no editor mutation', () => {
  const e = setup()
  e.tab({ kind: 'new', at: 'canvas-1' })
  e.tab({ kind: 'rename', id: 'canvas-2', title: '조명 비교' })
  e.input('following', 'height', '550')
  const initial = structuredClone(e.exportLayout())
  const find = (q: string) =>
    quickChoices(
      e,
      q,
      (id) => id,
      (id) => e.hasPending(id),
    )
  assert.deepEqual(find('조명비교')[0].action, { kind: 'tab', id: 'canvas-2' })
  assert.deepEqual(find('canvas 2')[0].action, { kind: 'tab', id: 'canvas-2' })
  assert.equal(find('캔버스1')[0].pending, true)
  assert.deepEqual(find('>PROFILER')[0].action, { kind: 'open', tool: 'profiler' })
  assert.equal(find('>모든 그룹').length, 0)
  assert.deepEqual(e.exportLayout(), initial)
  assert.deepEqual(splitCommand(e, 'canvas-2', 'right'), {
    kind: 'move',
    id: 'canvas-2',
    to: 'canvas-1',
    side: 'right',
  })
  e.tab(splitCommand(e, 'canvas-2', 'right'))
  assert.deepEqual(splitCommand(e, 'canvas-1', 'bottom'), {
    kind: 'new',
    at: 'canvas-1',
    side: 'bottom',
  })
  assert.equal(find('>모든 그룹').length, 1)
})
test('tab navigation keeps group undo available while a stale approval stays invalid', async () => {
  const e = setup()
  const review = e.review(
    {
      kind: 'everlight.commands',
      version: 1,
      id: 'add',
      base: baseOf(e),
      steps: [
        { id: 'second', kind: 'workspace.tab', action: { kind: 'new', at: 'canvas-1' } },
        {
          id: 'change',
          kind: 'game.edit',
          change: {
            kind: 'field',
            id: 'west-guard',
            property: 'height',
            value: 521,
            unit: 'm',
            document: 'world',
            revision: 0,
          },
        },
      ],
    },
    { workspace: true, game: true },
  )
  assert.ok(review.ok)
  assert.ok((await e.applyReview(review.value)).ok)
  const next = e.review(
    {
      kind: 'everlight.commands',
      version: 1,
      id: 'later',
      base: baseOf(e),
      steps: [
        {
          id: 'label',
          kind: 'workspace.tab',
          action: { kind: 'rename', id: 'canvas-1', title: '비교' },
        },
      ],
    },
    { workspace: true, game: false },
  )
  assert.ok(next.ok)
  assert.ok(e.tab({ kind: 'select', id: 'canvas-1' }).ok)
  assert.ok(!(await e.applyReview(next.value)).ok)
  assert.ok(e.canGroup('undo'))
  assert.ok((await e.travelGroup('undo')).ok)
  assert.deepEqual(e.workspace, sample)
  assert.deepEqual(e.game.world, defineWorld(source))
  assert.ok((await e.travelGroup('redo')).ok)
  assert.ok(e.tab({ kind: 'rename', id: 'canvas-2', title: '다음' }).ok)
  assert.ok(!e.canGroup('undo'))
})
test('finding a tool in inner tabs does not consume the first layout undo', () => {
  const e = setup()
  assert.ok(e.layout([arrange(e.workspace, 'tabs')]).ok)
  assert.ok(e.layout([{ kind: 'activate', id: 'following' }]).ok)
  assert.ok(e.travelLayout('undo').ok)
  assert.deepEqual(e.workspace, sample)
})
