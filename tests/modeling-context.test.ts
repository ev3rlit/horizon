import assert from 'node:assert/strict'
import test from 'node:test'
import { industrialCrate } from '../examples/procedural-modeling/crate.js'
import {
  compileContexts,
  set,
  transitions,
  type ResourceLease,
} from '../packages/engine/src/context/index.js'
import { materializeModel, type ModelArtifact } from '../packages/engine/src/modeling/index.js'
import { problem, value } from './support/operation.js'

test('B01: two Context consumers publish one display and hold the previous mesh until its last reader exits', async (t) => {
  const live = compileContexts({
    version: 1,
    inputs: [{ id: 'crate', type: 'string', default: 'original' }],
  }).create()
  t.after(() => live.dispose())
  const editor = live.open({ id: 'editor' })
  const preview = live.open({ id: 'preview', parent: 'editor' })
  const revisions = new Map([
    ['original', { revision: 1, width: 10 }],
    ['collapsed', { revision: 2, width: 0.5 }],
    ['narrow', { revision: 3, width: 8 }],
  ])
  const loaded: string[] = [],
    released: string[] = []
  const view = transitions(live, [{ key: 'crate' }], {
    async load(_, id): Promise<ResourceLease<ModelArtifact>> {
      loaded.push(id)
      const { revision, width } = revisions.get(id)!
      const artifact = value(materializeModel(industrialCrate(width), revision))
      return {
        value: artifact,
        release() {
          released.push(id)
          // The CPU host owns these buffers. Detachment makes an early release observable.
          const buffers = artifact.meshes.flatMap(({ positions, normals, uvs, indices }) =>
            [positions, normals, uvs, indices]
              .map((array) => array?.buffer)
              .filter((buffer) => buffer instanceof ArrayBuffer),
          )
          structuredClone(null, { transfer: buffers })
        },
      }
    },
  })
  value(await view.mount('editor'))
  value(await view.mount('preview'))
  const original = view.resource('editor', 'crate')
  assert.equal(original, view.resource('preview', 'crate'))
  assert.deepEqual(loaded, ['original'])
  assert.equal(view.stats().references, 2)
  const previous = original.meshes[0].positions
  const failed = problem(await view.apply('editor', [set('crate', 'collapsed')]))
  assert.equal(failed.code, 'context.resource')
  assert.equal(failed.cause?.code, 'model.collapsedFace')
  for (const scope of [editor, preview]) {
    assert.equal(scope.read('crate'), 'original')
    assert.equal(view.resource(scope.id, 'crate'), original)
  }
  assert.ok(previous.byteLength > 0)
  assert.deepEqual(released, [])

  const frame = view.retain('preview', 'crate')
  value(await view.apply('editor', [set('crate', 'narrow')]))
  const next = view.resource('editor', 'crate')
  assert.equal(next, view.resource('preview', 'crate'))
  assert.equal(next.revision, 3)
  assert.deepEqual(loaded, ['original', 'collapsed', 'narrow'])
  assert.equal(frame.value, original)
  assert.ok(previous.byteLength > 0)
  assert.deepEqual(released, [])
  frame.release()
  frame.release()
  assert.equal(previous.byteLength, 0)
  assert.deepEqual(released, ['original'])
  preview.dispose()
  assert.ok(next.meshes[0].positions.byteLength > 0)
  assert.equal(view.stats().references, 1)
  editor.dispose()
  assert.equal(next.meshes[0].positions.byteLength, 0)
  assert.deepEqual(released, ['original', 'narrow'])
  assert.equal(view.stats().resources, 0)
  assert.equal(view.stats().references, 0)
  assert.equal(view.stats().errors, 0)
})
