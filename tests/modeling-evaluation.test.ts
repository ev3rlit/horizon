import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { armorSource } from '../examples/procedural-modeling/armor.js'
import {
  compileModelSource,
  editModelSource,
  evaluateModel,
  openModelSource,
  selectModelFaces,
  selectedFace,
  inspectTopology,
} from '../packages/engine/src/modeling/index.js'
import { compile, inputs, math } from '../packages/engine/src/operation/index.js'
import { cadence } from '../packages/engine/src/signals/index.js'
import { frequency } from '../packages/engine/src/composition/index.js'
import { range, convert, quantity } from '../packages/engine/src/units/index.js'
import { value, problem } from './support/operation.js'

const up = { axis: [0, 1, 0], space: 'local', minDot: 0.999999, expect: 'one' } as const
test('P0-A/B: two placements share the same shape, not the same selection, and edits leave the previous version intact', () => {
  const input = armorSource('query', 8)
  input.program.compose.reverse()
  const old = value(openModelSource(input))
  const edit = { document: 'armor', revision: 0, call: 'plate', field: 'width', value: 10 }
  const current = value(editModelSource(old, edit))
  const [left, right] = current.parts
  assert.equal(left.solid, right.solid)
  assert.deepEqual([left.matrix[9], right.matrix[9]], [-6, 6])
  assert.equal(old.plan.source.program.compose[3].options.width, 8)
  assert.equal(old.selections[0].selection.area, 48)
  assert.equal(current.selections[0].selection.area, 60)
  assert.equal(problem(editModelSource(current, edit)).code, 'model.stale')
  const { vertices, edges, faces, corners } = inspectTopology(left.solid)
  assert.deepEqual([vertices.length, edges.length, faces.length, corners.length], [8, 12, 6, 24])
  const selection = current.selections[0].selection
  assert.deepEqual(value(selectedFace(left, selection)).key, ['plate', 'face', '+Y'])
  for (const part of [right, old.parts[0], value(evaluateModel(current.plan)).parts[0]]) {
    assert.equal(problem(selectedFace(part, selection)).code, 'model.selectionOwner')
  }
})
test('P0-B: world normals follow rotation, scale and reflection; local pins keep their parent', () => {
  const input = armorSource('query')
  Object.assign(input.program.compose[1].options, { rotation: [0, 0, Math.PI / 2] })
  const part = value(openModelSource(input)).parts[0]
  assert.equal(value(selectModelFaces(part, up)).area, 60)
  const world = { ...up, space: 'world' } as const
  const selected = value(selectModelFaces(part, world))
  assert.equal(selected.area, 24)
  assert.deepEqual(selected.faces[0].key, ['plate', 'face', '+X'])
  Object.assign(input.program.compose[1].options, { scale: [-1, 2, 3] })
  const mirrored = value(selectModelFaces(value(openModelSource(input)).parts[0], world))
  assert.deepEqual(mirrored.faces[0].key, ['plate', 'face', '-X'])
  assert.equal(mirrored.area, 144)
})
test('P0-D: saved operations accept explicit unit conversions and reject mixed units or negative results', () => {
  const schema = { length: z.number() }
  const operation = value(compile(math.multiply(inputs(schema).length, 1), { inputs: schema })).document
  function from(length: unknown) {
    const raw = armorSource('query')
    Object.assign(raw.program.compose[0].options, { width: { from: 'span', output: 'value' } })
    return {
      ...raw,
      program: {
        version: 1,
        compose: [
          ...raw.program.compose,
          { use: 'length.operation@1', options: { id: 'span', operation, bindings: { length } } },
        ],
      },
    }
  }
  const source = from(convert(quantity('cm', 1000), 'm'))
  const model = value(openModelSource(JSON.parse(JSON.stringify(source))))
  assert.equal(model.values.span, 10)
  assert.equal(model.selections[0].selection.area, 60)
  assert.equal(problem(openModelSource(from(quantity('cm', 1000)))).code, 'model.unit')
  assert.equal(problem(openModelSource(from(-1))).code, 'model.size')
})
test('P0-D: port size and sampling contract is checked before using the bound value', () => {
  const clock = cadence('model', frequency(4))
  const source = { direction: 'output', space: 'local', clock, range: range('m', 8, 10) }
  const target = { direction: 'input', space: 'local', clock, range: range('m', 1, 12) }
  const raw = armorSource('query')
  Object.assign(raw.program.compose[0].options, { width: { from: 'span', output: 'value' } })
  function from(patch: object, sample = 10) {
    return {
      ...raw,
      program: {
        version: 1,
        compose: [
          ...raw.program.compose,
          {
            use: 'length.port@1',
            options: { id: 'span', source: { ...source, ...patch }, target, sample },
          },
        ],
      },
    }
  }
  assert.equal(value(openModelSource(from({}))).selections[0].selection.area, 60)
  for (const [patch, code] of [
    [{ space: 'world' }, 'signal.space'],
    [{ range: range('m', 1, 15) }, 'signal.range'],
    [{ range: range('cm', 800, 1000) }, 'unit.mismatch'],
    [{ clock: cadence('model', frequency(8)) }, 'signal.clock'],
  ] as const)
    assert.equal(problem(compileModelSource(from(patch))).code, code)
  assert.equal(problem(openModelSource(from({}, 11))).code, 'unit.outOfRange')
})
test('P0-D: reject duplicate keys before indexing, require a nonempty selection when specified', () => {
  const part = value(openModelSource(armorSource('query'))).parts[0]
  const repeated = {
    ...part,
    solid: { ...part.solid, faces: [part.solid.faces[0], part.solid.faces[0]] },
  }
  assert.equal(problem(selectModelFaces(repeated, up)).code, 'model.duplicateKey')
  assert.equal(problem(selectModelFaces(part, { ...up, axis: [0, 0, 0] })).code, 'model.axis')
  const none = { ...up, axis: [1, 1, 1] } as const
  assert.equal(problem(selectModelFaces(part, { ...none, expect: 'nonempty' })).code, 'model.missing')
  assert.equal(value(selectModelFaces(part, { ...none, expect: 'many' })).faces.length, 0)
})
