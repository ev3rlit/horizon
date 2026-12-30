import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fieldNode, lowerField, toField } from '../src/features/field/node'

test('field declarations and programs keep missing operator data distinct from null', () => {
  const a = fieldNode('sample', 1, [])
  const b = fieldNode('sample', 1, [], null)
  const c = fieldNode('sample', 1, [], 'null')
  assert.equal(Object.hasOwn(a, 'values'), false)
  assert.equal(Object.hasOwn(b, 'values'), true)
  assert.deepEqual(JSON.parse(JSON.stringify(a)), a)
  const program = lowerField(fieldNode('mix', 1, [a, b, c, a]))
  assert.deepEqual(program, {
    steps: [
      { op: 'sample', width: 1, args: [], at: -1 },
      { op: 'sample', width: 1, args: [], at: -1, values: null },
      { op: 'sample', width: 1, args: [], at: -1, values: 'null' },
      { op: 'mix', width: 1, args: [0, 1, 2, 0], at: -1 },
    ],
    result: 3,
  })
  for (const data of [a, a.args, b, program, program.steps, ...program.steps, program.steps[3].args])
    assert(Object.isFrozen(data))
})

test('step identity sorts nested operator data and preserves width, op, array and argument order', () => {
  const op = 'sample,]"[\\'
  const values = { name: op, data: [{ x: 1, y: 2 }, false] }
  const a = fieldNode(op, 1, [], values)
  const b = fieldNode(op, 1, [], { data: [{ y: 2, x: 1 }, false], name: op })
  const c = fieldNode(op, 1, [], { name: op, data: [false, { x: 1, y: 2 }] })
  const d = fieldNode(op, 2, [], values)
  const e = fieldNode(op + 'x', 1, [], values)
  const pair = fieldNode('pair', 1, [a, c])
  const reversed = fieldNode('pair', 1, [c, b])
  const { steps, result } = lowerField(fieldNode('combine', 1, [a, b, c, d, e, pair, reversed]))
  assert.deepEqual(steps[result].args, [0, 0, 1, 2, 3, 4, 5])
  assert.deepEqual(steps[4].args, [0, 1])
  assert.deepEqual(steps[5].args, [1, 0])
  assert(Object.isFrozen(values.data[0]))
})

test('shared field bodies use the calling place while constants are shared across places', () => {
  const point = fieldNode('position', 3, [], undefined, 'volume')
  const offset = toField([1, 2, 3])
  const moved = fieldNode('shift', 3, [point, offset])
  const draped = fieldNode('drape', 3, [point, offset])
  const combined = fieldNode('combine', 3, [point, moved, draped, offset, moved])
  assert.equal(combined.space, 'volume')
  const { steps, result } = lowerField(combined)
  assert.deepEqual(
    steps.map(({ op, at, args }) => [op, at, args]),
    [
      ['position', -1, []],
      ['constant', -1, []],
      ['place.shift', -1, [1]],
      ['position', 2, []],
      ['place.drape', -1, [1]],
      ['position', 4, []],
      ['combine', -1, [0, 3, 5, 1, 3]],
    ],
  )
  assert.equal(result, 6)
})
