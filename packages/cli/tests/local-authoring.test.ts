import assert from 'node:assert/strict'
import test from 'node:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stringify } from 'yaml'
import {
  add,
  compileGame,
  component,
  divide,
  emit,
  entity,
  event,
  game,
  gameSchema,
  increment,
  local,
  multiply,
  ref,
  restoreGameResult,
  rule,
  seconds,
  sequence,
  wait,
  when,
  withValue,
  type Output,
  type Snapshot,
} from '../../../src/engine/composition/index.js'
import { cli } from './process.js'
import { project } from './sessions.js'
import { fragment, invokeFragment } from './fragments.js'

const stock = ref('Depot', 'stock')
const sent = ref('Depot', 'sent')
const batch = local('batch')
const half = divide(stock, 2)
const create = ['create', 'formula', 'local']
const compose = ['compose', 'effect', 'with-value']
const action = gameSchema.shape.entities.element.shape.rules.element.shape.effects.element
const dispatch = (body: unknown) =>
  game(
    entity(
      'Depot',
      component('stock', 100),
      component('sent', 0),
      rule('dispatch', when(event('ship'), action.parse(body))),
    ),
  )
const json = JSON.stringify

test('a quote survives a write, another order, and a saved wait without reading the new stock', async (t) => {
  const qty = await fragment([...create, 'batch'])
  assert.deepEqual(qty, batch)
  const debit = await fragment(['compose', 'formula', 'multiply', '--stdin', '--value', '-1'], {
    '-': qty,
  })
  const from = await fragment(['create', 'effect', 'increment', 'Depot.stock', '--expression', '-'], {
    '-': debit,
  })
  const to = await fragment(['create', 'effect', 'increment', 'Depot.sent', '--expression', '-'], {
    '-': qty,
  })
  const output = await fragment(['create', 'effect', 'emit', 'shipped', '--expression', '-'], {
    '-': qty,
  })
  const pause = wait(seconds(0.1))
  const steps = await fragment(['compose', 'effect', 'sequence', '--stdin'], {
    '-': [from, pause, to, output],
  })
  const body = await fragment([...compose, 'batch', '-f', 'steps.json', '--expression', '-'], {
    'steps.json': steps,
    '-': half,
  })
  assert.deepEqual(
    body,
    withValue(
      batch,
      half,
      sequence(
        increment(stock, multiply(batch, -1)),
        pause,
        increment(sent, batch),
        emit('shipped', batch),
      ),
    ),
  )
  const source = dispatch(body)
  const inputs = [
    { at: 0, event: 'ship', value: 0 },
    { at: 0.025, event: 'ship', value: 0 },
  ]
  const logs: Output[] = []
  const plan = compileGame(source)
  const run = plan.create({ seed: 0, inputs, onEmit: (x) => logs.push(x) })
  try {
    const { call, dir } = await project(t)
    await writeFile(join(dir, 'depot.yaml'), stringify(source))
    await writeFile(join(dir, 'orders.json'), json(inputs))
    const args = ['-f', 'depot.yaml', '--replay', 'orders.json']
    run.advanceToTick(50000)
    const saved: Snapshot = call(['create', 'snapshot', ...args, '--tick', '50000']).value
    assert.deepEqual(saved, run.snapshot())
    assert.equal(run.read(stock), 25)
    assert.equal(run.read(sent), 0)
    const entries = saved.flow.nodes.filter((n) => n.kind === 'binding')
    assert.deepEqual(
      entries.map((n) => n.value),
      [50, 25],
    )
    for (const tick of [99999, 100000, 125000]) {
      run.advanceToTick(tick)
      const actual = call(
        ['inspect', 'snapshot', '--stdin', '--tick', String(tick)],
        0,
        json(saved),
      ).value
      assert.deepEqual(actual.state, run.inspect())
      assert.deepEqual(actual.outputs, logs)
    }
    assert.deepEqual(
      logs.map((x) => x.value),
      [50, 25],
    )
    assert.equal(run.read(sent), 75)
    entries[0].path = ['effects', 47]
    const refused = restoreGameResult(saved)
    assert.ok(!refused.ok)
    assert.equal(refused.error.code, 'runtime.continuation')
    const invalid = call(['validate', 'snapshot', '--stdin'], 1, json(saved))
    assert.deepEqual(invalid.error, refused.error)
    assert.equal(invalid.locations[0].source[0], 'flow')
  } finally {
    run.dispose()
  }
})

test('an initializer reads the enclosing scope, later uses see the nearest declaration and zero is preserved', async () => {
  const qty = await fragment([...create, 'batch'])
  const inner = await fragment([...compose, 'batch', '--stdin', '--expression', 'next.json'], {
    '-': emit('inner', batch),
    'next.json': add(batch, 2),
  })
  const body = await fragment([...compose, 'batch', '--value', '0', '--stdin', '--with', 'last.json'], {
    '-': [emit('first', batch), inner],
    'last.json': emit('last', batch),
  })
  assert.deepEqual(
    body,
    withValue(
      batch,
      0,
      emit('first', batch),
      withValue(batch, add(batch, 2), emit('inner', batch)),
      emit('last', batch),
    ),
  )
  const world = compileGame(dispatch(body)).create()
  try {
    assert.deepEqual(
      world.send('ship').map((x) => [x.name, x.value]),
      [
        ['first', 0],
        ['inner', 2],
        ['last', 0],
      ],
    )
  } finally {
    world.dispose()
  }
  const self = await fragment([...compose, 'batch', '--stdin', '--expression', 'self.json'], {
    '-': emit('order', batch),
    'self.json': qty,
  })
  for (const invalid of [emit('lost', batch), self]) {
    const issue = cli(['compile', 'game', '--stdin'], 1, json(dispatch(invalid)))
    assert.equal(issue.error.code, 'binding.scope')
    assert.deepEqual(issue.locations[0].source.slice(-2), ['value', 'id'])
  }
})

test('invalid capture arguments fail before reading, and source errors name the right operand', async () => {
  const args = [...compose, 'batch', '-f', 'missing.json']
  for (const [argv, code] of [
    [create, 'input.required'],
    [[...create, 'not.valid'], 'schema.invalid'],
    [[...create, 'batch', '--value', '3'], 'input.conflict'],
    [[...compose, '--value', '2', '--stdin'], 'input.required'],
    [args, 'input.required'],
    [[...args, '--value', '3', '--expression', 'qty.json'], 'input.conflict'],
    [['compose', 'effect', 'sequence', '--stdin', '--value', '2'], 'input.conflict'],
    [['compose', 'effect', 'parallel', 'name', '--stdin'], 'input.conflict'],
  ] as const)
    assert.equal(cli([...argv], 1).error.code, code, argv.join(' '))
  const invalid = await invokeFragment([...compose, 'batch', '--stdin', '--expression', 'qty.json'], {
    '-': emit('out', batch),
    'qty.json': { kind: 'local', id: '!' },
  })
  assert.ok(!invalid.ok)
  assert.equal(invalid.locations?.[0].file, 'qty.json')
  const extra = await invokeFragment(
    [...compose, 'batch', '--value', '2', '--stdin', '--with', 'extra.json'],
    {
      '-': Array(64).fill(emit('out', batch)),
      'extra.json': emit('more', batch),
    },
  )
  assert.ok(!extra.ok)
  assert.equal(extra.locations?.[0].file, 'extra.json')
  assert.deepEqual(extra.locations?.[0].source, [])
})
