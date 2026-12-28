import test from 'node:test'
import assert from 'node:assert/strict'
import { tooling, displaced } from './pressings'
import { wingEditor } from './wing-editor'
import { evaluateModel, materializeModel } from '../../../packages/engine/src/modeling'
import { value } from './fender'
test('Incremental press uses one source history, preserves the right wing and replays exact detail', () => {
  const edit = wingEditor(tooling.front, 0)
  try {
    const original = edit.edit(0).detail.instances.find((p) => p.part === 'right')!.mesh
    for (const mm of [6, 12, 0]) {
      const { detail, created, reused } = edit.edit(mm)
      const { model } = edit.doc.read()
      assert.deepEqual(model.plan.source, displaced(tooling.front, mm))
      const fresh = value(evaluateModel(model.plan))
      assert.deepEqual(detail, value(materializeModel(fresh.parts, model.plan.revision)))
      assert.ok(reused.includes('wing'))
      assert.equal(created.length, 1)
      assert.equal(detail.instances.find((p) => p.part === 'right')!.mesh, original)
      assert.throws(() => edit.edit(mm === 0 ? 13 : -1))
      assert.equal(edit.doc.read().model, model)
      assert.equal(edit.edit(mm).detail, detail)
    }
  } finally {
    edit.dispose()
  }
})
