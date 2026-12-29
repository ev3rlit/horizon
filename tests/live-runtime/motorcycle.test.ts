import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { openModelProject, compileModelProject } from 'everlight-engine/modeling'
import { createLiveModel } from '../../packages/editor/src/live/documents'
import { read } from '../../examples/procedural-modeling/pickup/parameters'
import {
  extendMotorcycle,
  motorcycleProject,
} from '../../examples/procedural-modeling/motorcycle/design'

test('EMBER | add a powertrain to an existing frame, preserve fields and reopen editable modules', async (t) => {
  const doc = createLiveModel({ id: 'ember' })
  t.after(doc.close)
  const source = () => read(readModelProjectSync({ packageText: doc.source() }))
  const change = (edit: object) =>
    doc.apply({ target: { generation: 1 }, baseRevision: doc.observe().revision, ...edit })
  await change({ open: motorcycleProject() })
  const grow = async (stage: Parameters<typeof extendMotorcycle>[1], expected: number) => {
    await change({ source: extendMotorcycle(source(), stage) })
    assert.equal(doc.observe().groups?.length, expected)
  }
  assert.equal(doc.observe().placements, 30)
  await grow('frame', 8)
  await grow('engine', 12)
  await grow('body', 15)
  await change({ values: { saddleHeight: 825 } })
  const saved = source()
  const before = doc.observe()
  await grow('finish', 18)
  assert.equal(doc.observe().values?.saddleHeight, 825)
  const completed = source()
  assert.equal(completed.root.seed, 42)
  assert.equal(doc.observe().placements, 112)
  assert.throws(() => extendMotorcycle(completed, 'body'))
  await change({ history: 'undo' })
  assert.equal(source().digest, saved.digest)
  assert.equal(doc.observe().placements, before.placements)
  await change({ history: 'redo' })
  assert.equal(source().digest, completed.digest)
  await assert.rejects(change({ values: { lampHeight: 881 } }))
  assert.equal(source().digest, completed.digest)
  const model = read(
    openModelProject(read(compileModelProject(source())), { scope: { id: 'ember', generation: 2 } }),
  )
  t.after(model.dispose)
  const base = model.read()
  read(model.edit({ lampHeight: 870 }))
  const after = model.read()
  assert.deepEqual(after.model.rebuilt, ['lamp'])
  assert.equal(after.model.values.saddleHeight, 825)
  const instance = (m: typeof base, name: string) =>
    m.model.artifact.instances.find((row) => m.model.parts.get(row.id)?.id === name)!
  assert.equal(instance(after, 'tank').mesh, instance(base, 'tank').mesh)
  assert.notEqual(instance(after, 'lamp').mesh, instance(base, 'lamp').mesh)
  assert.equal(read(model.locate(instance(after, 'lamp').id)).definition?.file, 'parts.json')
})
