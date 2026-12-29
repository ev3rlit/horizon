import assert from 'node:assert/strict'
import test from 'node:test'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { motorcycleProject } from '../../examples/procedural-modeling/motorcycle/design'
import { read } from '../../examples/procedural-modeling/pickup/parameters'
import { sameDisplay, type Snapshot } from '../../packages/editor/src/live/client'
import { previewProjection, projection } from '../../packages/editor/src/live/projection'

const base = read(readModelProjectSync(motorcycleProject('body')))
const finish = read(readModelProjectSync(motorcycleProject('finish')))
const snapshot: Snapshot = {
  target: { kind: 'model', id: 'ember', generation: 1 },
  revision: 1,
  inputVersion: 2,
  cursor: 1,
  nextSequence: 1,
  writer: 'browser',
  digest: base.digest,
  values: base.root.values,
}
const draft = { ...snapshot, progress: { run: 7, previewId: 'draft1' } }
const reply = {
  previewId: 'draft1',
  revision: 1,
  entry: finish.entry,
  files: finish.files,
  digest: finish.digest,
}

test('PC08b | an input version can display several candidates and return to the same source', () => {
  assert.ok(!sameDisplay(undefined, snapshot))
  assert.ok(!sameDisplay(snapshot, draft))
  assert.ok(!sameDisplay(draft, { ...draft, progress: { run: 7, previewId: 'draft2' } }))
  assert.ok(!sameDisplay(draft, snapshot))
  assert.ok(!sameDisplay(draft, { ...draft, writer: 'reconnected' }))
  assert.ok(!sameDisplay(draft, { ...draft, target: { ...draft.target, kind: 'ui' } }))
  assert.ok(!sameDisplay(draft, { ...draft, target: { ...draft.target, generation: 2 } }))
  assert.ok(sameDisplay(draft, { ...draft, cursor: 3, views: [{ phase: 'confirmed' }] }))
})

test('PC08b | preview evaluation does not enter the render mirror or populate its undo history', async (t) => {
  const mirror = projection()
  t.after(mirror.close)
  const confirmed = await mirror.update(snapshot, {
    source: async () => ({ entry: base.entry, files: base.files, revision: 1 }),
  })
  assert.ok(confirmed)
  const before = confirmed.read()
  const candidate = await previewProjection(
    draft,
    {
      async preview(run, id) {
        assert.deepEqual([run, id], [7, 'draft1'])
        return reply
      },
    },
    () => true,
  )
  assert.equal(candidate?.model.preview, true)
  assert.equal(candidate.groups, 18)
  assert.equal(candidate.model.artifact.instances.length, 112)
  assert.equal(before.model.artifact.instances.length, 90)
  assert.equal(confirmed.read().model, before.model)
  assert.equal(confirmed.read().source, before.source)
  assert.equal(confirmed.read().canUndo, false)
  assert.equal(await mirror.update(snapshot, { source: () => assert.fail('cache miss') }), confirmed)
})

test('PC08b | in-flight candidate reads are discarded on supersession or disconnect', async () => {
  const pending = Promise.withResolvers<typeof reply>()
  let active = true
  const task = previewProjection(draft, { preview: () => pending.promise }, () => active)
  active = false
  pending.resolve({ ...reply, digest: 'unusable' })
  assert.equal(await task, undefined)
  for (const preview of [{ previewId: 'draft2' }, { revision: 2 }, { digest: 'mismatch' }]) {
    await assert.rejects(
      previewProjection(draft, { preview: async () => ({ ...reply, ...preview }) }, () => true),
      /live\.(stale|source)/,
    )
  }
  const fresh = await previewProjection(
    { ...draft, revision: null, inputVersion: 0 },
    { preview: async () => ({ ...reply, revision: null }) },
    () => true,
  )
  assert.equal(fresh?.model.preview, true)
})
