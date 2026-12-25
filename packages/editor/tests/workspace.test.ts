import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import source from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import reference from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
import { defineWorld, type World } from '../../../src/engine/world'
import { Editor } from '../src/model/editor'
import { defineWorkspace, arrange, type Layout } from '../src/model/workspace'

function setup(install = async (_: World) => {}) {
  return new Editor(defineWorkspace(reference), defineWorld(source), install)
}
const height = (e: Editor, index = 2) => {
  const f = e.game.world.architecture.features[index]
  assert.equal(f.kind, 'spire')
  return f.height
}

test('placement, game history and delayed input have distinct owners', async () => {
  const draws: World[] = []
  const e = setup(async (world) => {
    draws.push(world)
  })
  e.input('pinned', 'height', '510')
  assert.ok((await e.commit('pinned')).ok)
  e.input('following', 'height', '530')
  const draft = e.drafts.get('following')
  e.select('scene', 'east-guard')
  for (const kind of ['tabs', 'split', 'canvas'] as const) {
    assert.ok(e.layout([arrange(e.workspace, kind)]).ok)
    assert.equal(e.drafts.get('following'), draft)
    assert.equal(e.target('following'), 'east-guard')
    assert.equal(height(e), 510)
    assert.deepEqual(e.workspace.objects, reference.objects)
  }
  assert.equal(draws.length, 1)
  const final = e.workspace
  e.travelLayout('undo')
  assert.equal(height(e), 510)
  const split = e.workspace
  assert.notDeepEqual(split, final)
  assert.ok((await e.travelGame('undo')).ok)
  assert.equal(height(e), 470)
  assert.equal(e.workspace, split)
  e.travelLayout('redo')
  assert.ok((await e.travelGame('redo')).ok)
  assert.deepEqual(e.workspace, final)
  assert.equal(height(e), 510)
  assert.equal(draws.length, 3)
  const refused = await e.commit('following')
  assert.ok(!refused.ok)
  assert.equal(refused.error.code, 'revision.conflict')
  assert.equal(e.drafts.get('following'), draft)
  assert.equal(height(e), 510)
  assert.equal(height(e, 3), 470)
})

test('a deleted pin never follows selection and losing a draft requires an explicit discard', async () => {
  const e = setup()
  e.input('pinned', 'height', '515')
  assert.ok(!e.layout([{ kind: 'close', id: 'pinned' }]).ok)
  assert.ok((await e.edit([{ kind: 'remove', document: 'world', id: 'east-guard', revision: 0 }])).ok)
  assert.equal(e.target('pinned'), 'east-guard')
  const failed = await e.commit('pinned')
  assert.ok(!failed.ok)
  assert.equal(failed.error.code, 'feature.missing')
  assert.deepEqual(failed.error.path, ['architecture', 'features', 'east-guard', 'height'])
  assert.equal(e.drafts.get('pinned')?.text, '515')
  assert.equal(height(e), 470)
  assert.ok((await e.travelGame('undo')).ok)
  assert.equal(height(e), 470)
})
test('invalid trees, references, documents, closed scopes, and a failed batch never replace state', () => {
  const e = setup()
  const saved = e.workspace,
    game = e.game
  assert.deepEqual(defineWorkspace(parse(stringify(saved))), saved)
  assert.deepEqual(defineWorkspace(JSON.parse(JSON.stringify(saved))), saved)
  const cycle: Layout = { kind: 'tabs', active: 0, children: [] }
  cycle.children.push(cycle)
  for (const next of [
    { ...saved, objects: [...saved.objects, saved.objects[1]] },
    { ...saved, layout: { ref: 'missing' } },
    { ...saved, documents: { world: 'another-world.json' } },
    { ...saved, layout: cycle },
    ...[NaN, 0, 1, 2, Infinity].map((ratio) => ({
      ...saved,
      layout: { kind: 'split', axis: 'vertical', ratio, children: [{ ref: 'view' }, { ref: 'pinned' }] },
    })),
  ]) {
    assert.ok(!e.openLayout(next).ok)
    assert.equal(e.workspace, saved)
    assert.equal(e.game, game)
  }
  assert.ok(
    !e.layout([
      { kind: 'duplicate', id: 'pinned', as: 'copy' },
      { kind: 'close', id: 'view' },
    ]).ok,
  )
  assert.equal(e.workspace, saved)
  assert.equal(e.game, game)
})
test('moving and cloning maintain one reference per tool, independent pin and input', () => {
  const e = setup()
  for (let i = 0; i < 12; i++) {
    const as = 'copy-' + i
    assert.ok(
      e.layout([
        { kind: 'duplicate', id: 'pinned', as },
        { kind: 'float', id: as, position: [-i, 10], size: [380, 500] },
      ]).ok,
    )
    assert.ok(e.layout([{ kind: 'target', id: as, target: { kind: 'feature', id: 'west-guard' } }]).ok)
    e.input(as, 'height', '498')
    assert.ok(!e.drafts.has('pinned'))
    assert.equal(e.target('pinned'), 'east-guard')
    e.discard(as)
    assert.ok(
      e.layout([
        { kind: 'dock', id: as, to: 'following', side: 'tab' },
        { kind: 'close', id: as },
      ]).ok,
    )
    assert.deepEqual(e.workspace, reference)
    assert.deepEqual(defineWorkspace(e.workspace), e.workspace)
  }
  assert.deepEqual(e.game.world, defineWorld(source))
})
test('installation is serialized. A failed draw never advances history or consumes the draft', async () => {
  let finish!: () => void
  const e = setup(
    () =>
      new Promise((_resolve, reject) => {
        finish = () => reject(new Error('draw failed'))
      }),
  )
  const game = e.game
  e.input('pinned', 'height', '511')
  const drawing = e.commit('pinned')
  const overlap = await e.commit('pinned')
  assert.ok(!overlap.ok)
  assert.equal(overlap.error.code, 'document.busy')
  finish()
  assert.ok(!(await drawing).ok)
  assert.equal(e.game, game)
  assert.equal(e.drafts.get('pinned')?.text, '511')
  assert.equal(e.history.peek('undo'), undefined)
})
