import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify } from 'yaml'
import {
  add,
  atLeast,
  atomic,
  component,
  compileGame,
  detail,
  ensure,
  entity,
  errorDetailLimit,
  event,
  fail,
  game,
  gameSchema,
  increment,
  payload,
  reason,
  ref,
  reject,
  sequence,
  when,
} from '../../../src/engine/composition/index.js'
import { cli, processRun } from './process.js'
import { fragment, invokeFragment } from './fragments.js'

const effect = gameSchema.shape.entities.element.shape.rules.element.shape.effects.element
const stock = ref('Mill', 'grain')
const price = add(payload(), 1)
const enough = atLeast(stock, price)
const shortage = reason(
  'mill.short',
  detail('available', stock),
  detail('required', price),
  detail('ordered', payload()),
)
const append = ['compose', 'reason', '-f', 'base.json', '--with', '-']
const compose = ['compose', 'effect']

test('reason fragments stay ordered when composed again and drive a real atomic refusal', async () => {
  const available = await fragment(['create', 'detail', 'available', '--expression', '-'], {
    '-': stock,
  })
  const required = await fragment(['create', 'detail', 'required', '--expression', 'price.json'], {
    'price.json': price,
  })
  const ordered = await fragment(['create', 'detail', 'ordered', '--expression', '-'], {
    '-': payload(),
  })
  const base = await fragment(['create', 'reason', 'mill.short', '--with', '-'], { '-': available })
  const why = await fragment(append, { 'base.json': base, '-': [required, ordered] })
  assert.deepEqual(why, shortage)
  const ir = await fragment([...compose, 'ensure', '--stdin', '--with', 'enough.json'], {
    '-': why,
    'enough.json': enough,
  })
  assert.deepEqual(ir, ensure(enough, shortage))
  const sale = atomic(sequence(increment(stock, -2), effect.parse(ir)))
  const source = game(entity('Mill', component('grain', 6), when(event('bake'), sale)))
  const run = compileGame(source).prepare()
  try {
    const receipt = run.trySend('bake', 4)
    assert.ok(!receipt.ok)
    assert.deepEqual(receipt.error.context.details, { available: 4, required: 5, ordered: 4 })
    assert.equal(run.read(stock), 6)
    assert.ok(run.trySend('bake', 3).ok)
    assert.equal(run.read(stock), 4)
  } finally {
    run.dispose()
  }
})

test('a code without details stays compact, with identical wire data after JSON and YAML forwarding', async () => {
  const simple = await fragment(['create', 'reason', 'mill.closed'])
  assert.deepEqual(simple, reason('mill.closed'))
  for (const [mode, build] of [
    ['reject', reject],
    ['fail', fail],
  ] as const) {
    assert.deepEqual(
      await fragment([...compose, mode, '--stdin'], { '-': simple }),
      build('mill.closed'),
    )
    const result = processRun(
      [...compose, mode, '--stdin', '--input-format', 'yaml', '--pass-through'],
      stringify(shortage),
    )
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stderr, '')
    assert.deepEqual(JSON.parse(result.stdout), build(shortage))
  }
  assert.deepEqual(
    await fragment(['create', 'detail', 'available', '--value', '0']),
    detail('available', 0),
  )
  const denied = await invokeFragment(['create', 'detail', 'available', '--expression', 'x'])
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
})

test('detail limits and expression errors point to the appended document, duplicates to the linked game', async () => {
  const items = Array.from({ length: errorDetailLimit }, (_, i) => detail('x' + i, i))
  const maximum = reason('mill.short', items)
  const extra = await invokeFragment(append, { 'base.json': maximum, '-': detail('spill', 5) })
  assert.ok(!extra.ok)
  assert.equal(extra.error.code, 'schema.invalid')
  assert.equal(extra.locations?.[0].file, '-')
  assert.deepEqual(extra.locations?.[0].source, [])
  const invalid = await invokeFragment(append, {
    'base.json': shortage,
    '-': [items[0], { id: 'bad', value: 'oops' }],
  })
  assert.ok(!invalid.ok)
  assert.deepEqual(invalid.locations?.[0].source, [1, 'value'])
  const duplicate = await fragment(append, { 'base.json': shortage, '-': detail('available', 1) })
  const action = await fragment([...compose, 'reject', '-f', '-'], { '-': duplicate })
  const source = game(entity('Mill', component('grain', 6), when(event('bake'), effect.parse(action))))
  const linked = cli(['compile', 'game', '--stdin'], 1, stringify(source))
  assert.equal(linked.error.code, 'error.duplicateDetail')
  assert.deepEqual(linked.locations[0].source, [
    'entities',
    0,
    'rules',
    0,
    'effects',
    0,
    'details',
    3,
    'id',
  ])
  for (const [args, code] of [
    [['create', 'detail', 'invalid.name', '--value', '1'], 'schema.invalid'],
    [['create', 'detail', 'available', '--expression', '-', '--value', '1'], 'input.conflict'],
    [[...compose, 'reject', '--stdin', '--with', 'extra.json'], 'input.conflict'],
    [[...compose, 'ensure', '--stdin'], 'input.required'],
  ] as const)
    assert.equal(cli([...args], 1).error.code, code)
})
