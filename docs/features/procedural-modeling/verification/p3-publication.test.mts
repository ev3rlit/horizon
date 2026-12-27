// Check the existing CPU paths the proposed host will coordinate.
import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { collection, compile, execute, inputs, math } from 'everlight-engine/operation'
import {
  modelOptionPath,
  openModelSession,
  openModelSource,
  selectModelFaces,
  solidVolume,
} from 'everlight-engine/modeling'
import { armorSource } from '../../../../examples/procedural-modeling/armor.ts'
import { value, problem } from '../../../../tests/support/operation.ts'

test('P3-A: complete author inputs yield 2 then 3 for both face table histories', () => {
  const schema = { length: z.number(), faces: z.array(z.object({ id: z.string(), role: z.string() })) }
  const { length, faces } = inputs(schema)
  const operation = value(compile(math.divide(length, collection.count(faces)), { inputs: schema }))
  const base = {
    length: 12,
    faces: ['top', 'bottom', 'left', 'right', 'front', 'back'].map((id) => ({ id, role: 'armor' })),
  }
  const run = (snapshot: typeof base) => value(execute(operation, { inputs: snapshot }))
  for (const changed of [false, true]) {
    const next = structuredClone(base)
    next.length = 18
    if (changed) next.faces[0].role = 'window'
    assert.deepEqual([run(base), run(next)], [2, 3])
  }
})

test('P3-A: the same one-face count retargets the unpinned rule but rejects a pin', () => {
  const {
    parts: [port],
  } = value(openModelSource(armorSource('query')))
  const filter = { space: 'local', axis: [0, 1, 0], minDot: 0.999999, expect: 'one' } as const
  const pin = value(selectModelFaces(port, filter)).faces[0].key
  assert.deepEqual(pin, ['plate', 'face', '+Y'])
  const next = { ...filter, axis: [1, 0, 0] as const }
  assert.equal(problem(selectModelFaces(port, { ...next, pin })).code, 'model.retargeted')
  assert.deepEqual(
    value(selectModelFaces(port, next)).faces.map((f) => f.key),
    [['plate', 'face', '+X']],
  )
})

test('P3-C/D: a rejected request consumes no document revision and two writers cannot edit revision 0', (t) => {
  const a = value(openModelSession(armorSource(), undefined, 1))
  const b = value(openModelSession(armorSource(), undefined, 2))
  t.after(() => {
    a.dispose()
    b.dispose()
  })
  const start = b.read()
  const edit = { document: 'armor', revision: 0, call: 'plate', field: 'width', value: 8 }
  assert.deepEqual(modelOptionPath(a.read().plan, edit.call, edit.field), [
    'program',
    'compose',
    0,
    'options',
    'width',
  ])
  assert.equal(problem(a.edit({ ...edit, value: -1 })).code, 'schema.invalid')
  assert.equal(a.read().plan.revision, 0)
  const accepted = value(a.edit(edit))
  assert.equal(accepted.plan.revision, 1)
  assert.equal(solidVolume(accepted.parts[1].solid), 192)
  assert.equal(problem(a.edit({ ...edit, value: 9 })).code, 'model.stale')
  assert.equal(a.read(), accepted)
  assert.equal(b.read(), start)
  assert.equal(solidVolume(start.parts[1].solid), 240)
  const back = value(a.undo(1))
  assert.equal(back.plan.revision, 2)
  assert.deepEqual(back.parts, start.parts)
})
