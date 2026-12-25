import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defineWorld, serializeWorld } from '../../../src/engine/world'
import source from '../../../examples/studio/worlds/01-boreal.json' with { type: 'json' }
import reference from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
import { defineWorkspace } from '../src/model/workspace'
import { beginField, planWorld, resolveTarget, type DocumentState } from '../src/model/edit'

const initial = (): DocumentState => ({ id: 'world', revision: 0, world: defineWorld(source) })
const workspace = defineWorkspace(reference)
const heights = (state: DocumentState) =>
  JSON.parse(serializeWorld(state.world))
    .architecture.features.slice(2)
    .map((f: { height: number }) => f.height)

test('pinned east and delayed west remain distinct after a scene selection change', () => {
  const document = initial()
  const selections = { 'world/scene': 'west-guard' }
  const [, pinned, following] = workspace.objects
  const begin = (tool: typeof pinned, state: DocumentState) =>
    beginField(state, resolveTarget(tool, selections)!, 'height')
  const east = begin(pinned, document)
  const first = planWorld(document, [{ ...east, value: 510 }])
  assert.ok(first.ok)
  assert.deepEqual(heights(first.value), [510, 470])
  assert.deepEqual(heights(document), [470, 470])
  assert.equal(selections['world/scene'], 'west-guard')
  const west = { ...begin(following, first.value), value: 530 }
  selections['world/scene'] = 'east-guard'
  assert.equal(resolveTarget(following, selections), 'east-guard')
  const delayed = planWorld(first.value, [west])
  assert.ok(delayed.ok)
  assert.deepEqual(heights(delayed.value), [510, 530])
  assert.deepEqual(heights(first.value), [510, 470])
})

test('a batch is atomic, unit checked and cannot write through a stale document, even after reordering', () => {
  const state = initial()
  const east = { ...beginField(state, 'east-guard', 'height'), value: 510 }
  const west = { ...beginField(state, 'west-guard', 'height'), value: 530 }
  for (const bad of [
    { ...west, unit: '°' },
    { ...west, revision: 1 },
    { ...west, document: 'other' },
    { ...west, value: NaN },
    { ...west, value: 0 },
    { ...west, id: 'deleted' },
    { ...west, id: 'causeway' },
  ]) {
    const result = planWorld(state, [east, bad])
    assert.ok(!result.ok)
    assert.deepEqual(heights(state), [470, 470])
  }
  state.world.architecture.features.reverse()
  const result = planWorld(state, [east, west])
  assert.ok(result.ok)
  assert.deepEqual(
    result.value.world.architecture.features.slice(0, 2).map((f) => f.kind === 'spire' && f.height),
    [530, 510],
  )
})
