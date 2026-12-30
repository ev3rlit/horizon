import assert from 'node:assert/strict'
import test from 'node:test'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { compileModelProject, openModelProject } from 'everlight-engine/modeling'
import type { Result } from 'everlight-engine/result'
import { castellaProject } from '../examples/procedural-modeling/castella/design.ts'
import { bindGrowth, validateGrowth } from '../examples/procedural-modeling/castella/presentation.ts'
import { moment } from '../examples/procedural-modeling/castella/growth.ts'
import { createLiveModel } from '../packages/editor/src/live/documents.ts'
function get<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const target = { kind: 'model', id: 'castella', generation: 1 }
function session(legacy = false) {
  const open = structuredClone(castellaProject())
  if (legacy) {
    const file = open.files.find((f) => f.path === open.entry)!
    const root = JSON.parse(file.text)
    delete root.presentation
    delete root.inputs.widthPct
    delete root.values.widthPct
    file.text = JSON.stringify(root)
  }
  const owner = createLiveModel({ id: target.id, open })
  let sequence = 0
  const apply = (edit: object) =>
    owner.apply({
      target,
      baseRevision: owner.observe().revision,
      changeId: { writer: 'pilot', sequence: ++sequence },
      ...edit,
    })
  const source = () => get(readModelProjectSync({ packageText: owner.source() }))
  return { owner, apply, source }
}
test('PM11 | fixed-time width edits survive save and open without reassembling the animal', async (t) => {
  const { owner, apply, source } = session()
  t.after(() => owner.close())
  const original = owner.source()
  const doc = get(
    openModelProject(get(compileModelProject(source())), {
      scope: { id: target.id, generation: 1 },
      validateCandidate(model, src) {
        assert.equal(model.values.widthPct, src.root.values.widthPct)
        return validateGrowth(model)
      },
    }),
  )
  t.after(() => doc.dispose())
  const pose = () => {
    const src = source()
    const model = get(get(compileModelProject(src)).evaluate(src.root.values, false))
    const frame = bindGrowth(model)
    return [5.6, 11.9].map((s) => frame(moment(s).body.age).neckWidth)
  }
  const baseline = pose()
  assert.ok(Math.abs(baseline[0] - 0.8773219662) < 1e-10)
  assert.equal(baseline[1], 0.76)
  for (const widthPct of [0, 0.76, 151]) {
    await assert.rejects(apply({ values: { widthPct } }))
    assert.equal(owner.source(), original)
    assert.equal(owner.observe().revision, 0)
  }
  await apply({ values: { widthPct: 100 } })
  get(doc.edit({ widthPct: 100 }))
  assert.deepEqual(doc.read().model.rebuilt, [])
  assert.deepEqual(pose(), [1, 1])
  const saved = owner.source()
  const cause = owner.query({ query: { instance: 'throat_coat' } })
  assert.deepEqual(cause.cause?.parents, ['barrel_coat', 'head_honey'])
  assert.equal(cause.cause?.value, 'values.widthPct')
  assert.ok(cause.fields?.some((f) => f.field === 'widthPct'))
  await apply({ history: 'undo' })
  assert.equal(owner.source(), original)
  assert.deepEqual(pose(), baseline)
  await apply({ history: 'redo' })
  assert.equal(owner.source(), saved)
  assert.deepEqual(pose(), [1, 1])
  const fresh = createLiveModel({ id: target.id, open: source() })
  t.after(() => fresh.close())
  assert.equal(fresh.source(), saved)
})
test('PM11 | opening a v1 giraffe is inert until a single undoable upgrade', async (t) => {
  const { owner, apply, source } = session(true)
  t.after(() => owner.close())
  const original = owner.source()
  assert.equal(source().root.presentation, undefined)
  assert.equal(bindGrowth({ values: source().root.values })(1).neckWidth, 0.76)
  await apply({ values: { widthPct: 100 } })
  assert.equal(owner.observe().revision, 1)
  assert.ok(source().root.presentation)
  assert.equal(source().root.values.widthPct, 100)
  await apply({ history: 'undo' })
  assert.equal(owner.source(), original)
})
test('PM11 | reject an unknown library, then edit the saved extension coefficient in metres', async (t) => {
  const { owner, apply, source } = session()
  t.after(() => owner.close())
  const src = source(),
    path = src.entry
  const root = JSON.parse(src.files.find((f) => f.path === path)!.text)
  const edit = () =>
    apply({
      source: { changes: [{ path, text: JSON.stringify(root), beforeDigest: src.digests[path] }] },
    })
  root.presentation.library = 'giraffe@2'
  await assert.rejects(edit())
  assert.equal(source().digest, src.digest)
  root.presentation.library = 'giraffe@1'
  root.presentation.program.compose[0].options.extensionMetres = 0.318
  await edit()
  const frame = bindGrowth(source().root)(1)
  assert.equal(frame.neckExtension, 0.318)
  assert.equal(frame.neckWidth, 0.76)
})
