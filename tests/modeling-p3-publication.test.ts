import assert from 'node:assert/strict'
import test from 'node:test'
import { armorSource } from '../examples/procedural-modeling/armor.js'
import { generateAsset, initial } from '../examples/procedural-modeling/p3-assets.js'
import { mixedHistory } from '../examples/procedural-modeling/p3-updates.js'
import { publicationInputs, publicationTrace } from '../examples/procedural-modeling/p3-publication.js'
import { p0Inputs } from '../examples/procedural-modeling/verify-inputs.js'
import {
  compareModelEvaluations,
  observeModel,
  openModelSession,
  openModelSource,
  pickModelFace,
  selectModelFaces,
} from '../packages/engine/src/modeling/index.js'
import { problem, value } from './support/operation.js'

test('P3-A/1: separate incremental single-table counts from the two stale mixed histories', () => {
  for (const changed of [false, true]) {
    const history = mixedHistory(changed)
    assert.deepEqual(
      history.map((x) => x.cut.stamps[1].revision),
      [0, changed ? 1 : 0],
    )
    assert.deepEqual(
      history.map((x) => x.full),
      [2, 3],
    )
    assert.deepEqual(
      history.map((x) => x.roleCount),
      [6, changed ? 5 : 6],
    )
    assert.ok(history.every((x) => x.mode === 'incremental'))
    const next = history[1]
    assert.equal(next.comparison.status, next.tracked === next.full ? 'match' : 'different')
    if (next.comparison.status === 'different')
      assert.deepEqual(next.comparison.path, ['facts', 'width', 0])
  }
})
test('P3-A/2: equal counts do not authorize retargeting a face', () => {
  const {
    parts: [owner],
  } = value(openModelSource(armorSource('query')))
  const filter = { axis: [0, 1, 0], space: 'local', minDot: 0.999999, expect: 'one' } as const
  const pin = value(selectModelFaces(owner, filter)).faces[0].key
  const next = { ...filter, axis: [1, 0, 0] as const }
  assert.equal(problem(selectModelFaces(owner, { ...next, pin })).code, 'model.retargeted')
  const keys = value(selectModelFaces(owner, next)).faces.map((f) => f.key)
  assert.deepEqual(keys, [['plate', 'face', '+X']])
  const input = { cut: mixedHistory(false)[1].cut, values: { length: 18, faces: [pin] } }
  const observations = (valueOf: unknown) =>
    value(observeModel(input, [owner], [{ path: ['roof'], unit: 'exact', value: valueOf }]))
  assert.equal(
    value(compareModelEvaluations(observations(keys), observations([pin]))).status,
    'different',
  )
})
test('P3-B/3: changing only paint preserves every mesh and placement but changes tint', () => {
  const a = value(generateAsset('B05', initial, 0))
  const b = value(generateAsset('B05', { ...initial, color: '#C47534' }, 1))
  assert.deepEqual(a.report.shapes, b.report.shapes)
  assert.deepEqual(a.artifact.meshes, b.artifact.meshes)
  const maps = (x: typeof a) => x.artifact.instances.map((i) => [i.part, i.matrix])
  assert.deepEqual(maps(a), maps(b))
  assert.notDeepEqual(a.artifact.instances[1].tint, b.artifact.instances[1].tint)
})
test('P3-D/4: separate owners reject stale second writers and preserve undo in the other scope', (t) => {
  const a = value(openModelSession(armorSource(), undefined, 1)),
    b = value(openModelSession(armorSource(), undefined, 2))
  t.after(() => {
    a.dispose()
    b.dispose()
  })
  const before = b.read()
  const edit = { revision: 0, document: 'armor', call: 'plate', field: 'width', value: 8 }
  const changed = value(a.edit(edit))
  assert.equal(changed.plan.revision, 1)
  assert.equal(problem(a.edit({ ...edit, value: 9 })).code, 'model.stale')
  assert.equal(a.read(), changed)
  assert.equal(b.read(), before)
  assert.equal(problem(b.undo(0)).code, 'model.noUndo')
  assert.deepEqual(value(a.undo(1)).parts, before.parts)
})

for (const [i, name] of publicationInputs.entries()) {
  test('P3-C/' + (i + 5) + ': ' + name, async () => {
    const trace = await publicationTrace(name)
    const { draft, evaluation, view, file, generation, revision } = trace.versions
    const expected = [
      [9, 9, 9, 'f7', 1, 1, undefined],
      [9, 7, 7, 'f7', 1, 0, 'schema.invalid'],
      [9, 9, 7, 'f7', 1, 1, 'fixture.gpuPrepare'],
      [9, 9, 9, 'fx', 1, 1, 'revision.conflict'],
      [0, 0, 0, 'f7', 2, 0, undefined],
    ]
    assert.deepEqual(
      [draft, evaluation, view, file, generation, revision, trace.diagnostic],
      expected[i],
    )
    assert.deepEqual(trace.published, evaluation === 9 ? [9] : [])
    assert.deepEqual(trace.dropped, name === 'invalid' ? [9, 8] : [8])
    assert.equal(trace.late, name === 'reopen' ? 'execution.closed' : 'model.stale')
    assert.equal(trace.duplicate, name === 'reopen' ? 'execution.closed' : 'execution.staleCompletion')
    assert.deepEqual(trace.releasedBeforeFinalReader, [])
    assert.deepEqual(trace.released, view === 9 ? ['r7', 'r9'] : ['r7'])
    assert.equal(trace.held, 0)
    assert.equal(trace.submitted[0].stamp.revision, 8)
    assert.equal(trace.submitted[0].ticket.scope.generation, 1)
    assert.ok(trace.writes.some((w) => w.request === 7 && w.target === 'scene.vertices' && w.bytes > 0))
    assert.equal(
      trace.writes.some((w) => w.request === 9 && w.revision === 1),
      view === 9,
    )
    assert.equal(
      trace.writes.some((w) => w.request === 8),
      false,
    )
    if (name === 'file')
      assert.notEqual(trace.conflict?.context.current, trace.conflict?.context.expected)
    if (name === 'reopen') assert.equal(trace.beforeReopen?.draft, 7)
  })
}

test('P3-E input: GLB imports report their losses and cannot invent an original editable face', async () => {
  const { box, glb } = await p0Inputs()
  const hit = { revision: glb.revision, instance: glb.instances[0].id, triangle: 0 }
  const file = value(pickModelFace(glb, hit))
  assert.ok(file.face.includes('triangle'))
  assert.notDeepEqual(file.face, value(pickModelFace(box, hit)).face)
  assert.match(glb.losses.join(' '), /history/)
  assert.match(glb.losses.join(' '), /TEXCOORD_1/)
  assert.equal(problem(pickModelFace(glb, { ...hit, level: 1 })).code, 'model.selectionLevel')
})
