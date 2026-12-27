// Round 1. Observe P1's public boundary, without implementing the new host.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  box,
  compileModel,
  instancesFrom,
  materializeModel,
  model,
  modelSourceSchema,
  openModelSource,
  pickModelFace,
  selectedFace,
  type Placement,
} from 'everlight-engine/modeling'
import { problem, value } from '../../../../tests/support/operation.ts'
import { corridorSource } from '../p2-input.mts'
import armor from '../armor.source.json' with { type: 'json' }

test('Selection belongs to one evaluated part even when a later part keeps its face key', () => {
  const a = value(openModelSource(armor))
  const cap = a.selections.find((row) => row.call === 'lift' && row.output === 'cap')!.selection
  const part = a.parts[0]
  assert.equal(a.plan.source.outputs[0], 'finish')
  assert.equal(part.id, 'port')
  assert.equal(cap.owner.id, 'port')
  assert.notEqual(cap.owner, part)
  const key = value(selectedFace(cap.owner, cap)).key
  assert.deepEqual(key, ['lift', 'cap', ['border', 'inner', ['plate', 'face', '+Y']]])
  assert.ok(part.solid.faces.some((f) => f === cap.faces[0]))
  assert.equal(problem(selectedFace(part, cap)).code, 'model.selectionOwner')
})

test('The same artifact hit resolves to two different placements in independent evaluations', () => {
  const hit = { revision: 7, instance: 'draw0', triangle: 0 }
  const picked = [0, 4].map((first) => {
    const a = value(openModelSource(corridorSource(first, 8), undefined, 7))
    const artifact = value(materializeModel(a.parts, a.plan.revision))
    assert.equal(problem(pickModelFace(artifact, { ...hit, revision: 6 })).code, 'model.staleDisplay')
    return value(pickModelFace(artifact, hit))
  })
  assert.deepEqual(
    picked.map((p) => p.part),
    ['m0', 'm4'],
  )
  assert.deepEqual(picked[0].face, picked[1].face)
})

test('B04 scale: one model3d shape supports 1024 placements, 1025 authored calls exceed v1', () => {
  const rows: Placement[] = Array.from({ length: 1024 }, (_, n) => {
    const i = n % 32,
      j = Math.floor(n / 32)
    return { id: 'p' + i + '_' + j, position: [12 * i, 0, 8 * j] }
  })
  const plan = compileModel(model(box([10, 4, 6])))
  const result = instancesFrom(plan, rows)
  assert.equal(result.shapes.length, 1)
  assert.deepEqual(
    result.instances.map((r) => r.site),
    rows.map((r) => r.id),
  )
  assert.deepEqual(result.instances[1023].matrix.slice(9), [372, 0, 248])
  const expanded = {
    ...armor,
    program: {
      version: 1,
      compose: [
        armor.program.compose[0],
        ...rows.map(({ id, position }) => ({
          use: 'part.place@1',
          options: { id, input: 'plate', position },
        })),
      ],
    },
    outputs: rows.map((row) => row.id),
  }
  const parsed = modelSourceSchema.safeParse(expanded)
  assert.ok(!parsed.success)
  assert.deepEqual(
    parsed.error.issues.map(({ code, path }) => [code, path]),
    [['too_big', ['program', 'compose']]],
  )
})
