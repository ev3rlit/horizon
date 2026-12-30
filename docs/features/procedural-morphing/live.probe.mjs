// In-process document and projection only. The extra control never enters the project on disk.
import assert from 'node:assert/strict'
import * as modeling from 'everlight-engine/modeling'
import * as authoring from 'everlight-engine/authoring'
import { createLiveModel } from '../../../packages/editor/src/live/documents.ts'
import { projection } from '../../../packages/editor/src/live/projection.ts'
import { sameDisplay } from '../../../packages/editor/src/live/client.ts'
import {
  castella,
  castellaModel,
  castellaProject,
} from '../../../examples/procedural-modeling/castella/design.ts'

const id = 'castella'
const target = { kind: 'model', id, generation: 1 }
const snapshot = (owner) => ({ ...owner.observe(), target, writer: 'probe' })
async function verify(open, field, invalid, desired) {
  const owner = createLiveModel({ id, open })
  const mirror = projection()
  const client = { source: async () => owner.query({ source: true }) }
  const apply = (edit) => owner.apply({ baseRevision: owner.observe().revision, ...edit })
  try {
    const first = snapshot(owner)
    const doc = await mirror.update(first, client)
    const old = doc.read().model
    const previous = first.values[field]
    const affected = Array.from(old.parts.keys()).filter((key) =>
      doc.inspect(key).some((f) => f.field === field),
    ).length
    assert.ok(doc.inspect().some((f) => f.field === field))
    await assert.rejects(apply({ values: invalid }), (error) => {
      assert.equal(
        error.message,
        field === 'neckLength'
          ? 'values.neckWidth · model.argument'
          : 'values.widthPct · schema.invalid',
      )
      console.log(field, 'refused', error.message)
      return true
    })
    assert.deepEqual(snapshot(owner), first)
    const counts = []
    let last = first
    for (const [change, expected] of [
      [{ values: { [field]: desired } }, desired],
      [{ history: 'undo' }, previous],
      [{ history: 'redo' }, desired],
    ]) {
      const applied = await apply(change)
      counts.push(applied.rebuilt)
      const next = snapshot(owner)
      assert.ok(!sameDisplay(last, next))
      assert.equal(next.revision, last.revision + 1)
      assert.equal(next.inputVersion, last.inputVersion + 1)
      const view = await mirror.update(next, client)
      const state = view.read()
      assert.equal(state.source.digest, next.digest)
      assert.equal(state.model.dimensions[field], expected)
      if (change.history === 'undo') assert.equal(next.digest, first.digest)
      if (!change.history && field === 'widthPct') {
        assert.notEqual(state.model, old)
        assert.equal(state.model.artifact.instances[0].mesh, old.artifact.instances[0].mesh)
      }
      last = next
    }
    assert.equal(affected, field === 'neckLength' ? 18 : 0)
    assert.deepEqual(counts, field === 'neckLength' ? [8, 8, 8] : [0, 0, 0])
    const source = authoring.readModelProjectSync({ packageText: owner.source() })
    assert.ok(source.ok)
    const fresh = createLiveModel({ id, open: source.value })
    try {
      assert.equal(fresh.source(), owner.source())
      assert.equal(fresh.observe().values[field], desired)
      assert.equal(fresh.observe().revision, 0)
      console.log({
        field,
        previous,
        desired,
        affected,
        counts,
        reopened: fresh.observe().values[field],
      })
    } finally {
      fresh.close()
    }
  } finally {
    mirror.close()
    owner.close()
  }
}

await verify(castellaProject(), 'neckLength', { neckWidth: 0.76 }, 665)
const { root } = castellaModel
const widthPct = { type: 'number', label: 'Width (%)', min: 1, max: 150, step: 1, default: 76 }
const edited = modeling.modelAssemblySource(
  {
    ...castellaModel,
    root: { ...root, inputs: { ...root.inputs, widthPct }, values: { ...root.values, widthPct: 76 } },
  },
  castella.flatMap((s) => s.items),
)
await verify(edited, 'widthPct', { widthPct: 0.76 }, 100)
