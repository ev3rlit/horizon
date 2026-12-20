import assert from 'node:assert/strict'
import test from 'node:test'
import { numeric, override, ref } from '../../../src/engine/composition/index.js'
import { fragment, invokeFragment } from './fragments.js'

function* permutations<T>(remaining: T[]): Generator<T[]> {
  if (!remaining.length) yield []
  for (const [i, value] of remaining.entries()) {
    for (const rest of permutations(remaining.filter((_, j) => i !== j))) yield [value, ...rest]
  }
}
const attrs = [{ type: 'number' as const }, { min: 0 }, { max: 1 }, { default: 0.4 }]
const create = ['create', 'numeric', '--stdin']
const append = ['numeric', '-f', 'gauge.json', '--with', '-']
const gauge = numeric(attrs)
test('numeric attributes commute in all 24 orders and the result composes again', async () => {
  let count = 0
  for (const order of permutations(attrs)) {
    const type = await fragment(create, { '-': order })
    assert.deepEqual(type, numeric(order))
    assert.deepEqual(type, { type: 'number', default: 0.4, min: 0, max: 1 })
    count++
  }
  assert.equal(count, 24)
  const doc = { 'gauge.json': gauge, '-': { immutable: true } }
  const locked = await fragment(['compose', ...append], doc)
  assert.deepEqual(locked, numeric(gauge, { immutable: true }))
  const change = { computed: ref('Power', ['fraction']) }
  const changed = await fragment(['override', ...append], { 'gauge.json': locked, '-': change })
  assert.deepEqual(changed, numeric(gauge, { immutable: true }, override(change)))
  assert.deepEqual(
    await fragment(create, { '-': [override(change), gauge, { immutable: true }] }),
    changed,
  )
  assert.deepEqual(await fragment(['compose', ...append], { 'gauge.json': gauge, '-': [] }), gauge)
})
test('numeric conflicts, missing overrides and bad defaults keep both the SDK issue and their input addresses', async () => {
  const repeated = await invokeFragment(['compose', ...append], {
    'gauge.json': gauge,
    '-': [{ immutable: true }, { initialize: 1 }],
  })
  assert.ok(!repeated.ok)
  assert.equal(repeated.error.code, 'field.duplicate')
  assert.deepEqual(repeated.error.path, ['parts', 2, 'initialize'])
  assert.deepEqual(repeated.error.context.previous, ['parts', 0, 'default'])
  assert.deepEqual(
    repeated.locations?.map((x) => [x.file, x.source]),
    [
      ['-', [1, 'initialize']],
      ['gauge.json', ['default']],
    ],
  )
  const duplicate = await invokeFragment(['override', ...append], {
    'gauge.json': gauge,
    '-': [{ default: 0.3 }, { default: 0.2 }],
  })
  assert.ok(!duplicate.ok)
  assert.equal(duplicate.error.code, 'field.duplicate')
  assert.deepEqual(
    duplicate.locations?.map((x) => x.source),
    [
      [1, 'default'],
      [0, 'default'],
    ],
  )
  const missing = await invokeFragment(create, { '-': [override({ max: 1 }), { type: 'number' }] })
  assert.ok(!missing.ok)
  assert.equal(missing.error.code, 'field.missing')
  assert.deepEqual(missing.locations?.[0].source, [0, 'item', 'max'])
  const invalid = await invokeFragment(['override', ...append], {
    'gauge.json': gauge,
    '-': { default: 2 },
  })
  assert.ok(!invalid.ok)
  assert.equal(invalid.error.code, 'field.range')
  assert.deepEqual(invalid.locations?.[0].source, ['default'])
  assert.equal(invalid.locations?.[0].file, '-')
  const bad = await invokeFragment(create, { '-': [{ type: 'integer' }, { default: 1.5 }] })
  assert.ok(!bad.ok)
  assert.equal(bad.error.code, 'field.range')
  assert.deepEqual(bad.locations?.[0].source, [1, 'default'])
  for (const value of [
    [{ type: 'integer' }, { min: 2 }, { max: 1 }],
    [{ type: 'string' }],
    [{ unit: 'nonsense' }],
    [{ type: 'integer' }, { default: '1' }],
    [{ type: 'number' }, { execution: 'user input' }],
  ]) {
    const result = await invokeFragment(create, { '-': value })
    assert.ok(!result.ok)
  }
})
