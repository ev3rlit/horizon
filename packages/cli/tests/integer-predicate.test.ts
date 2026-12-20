import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify } from 'yaml'
import {
  above,
  and,
  compileGame,
  component,
  conditionSchema,
  divide,
  emit,
  ensure,
  entity,
  event,
  game,
  isSafeInteger,
  local,
  payload,
  ref,
  when,
  withValue,
} from '../../../src/engine/composition/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { fragment } from './fragments.js'
import { cli, processRun } from './process.js'

const check = ['create', 'predicate', 'safe-integer', '--stdin']
const json = JSON.stringify
const count = ref('count')

test('the query uses the public numeric primitive on both sides of the exact integer interval', async () => {
  const result = await fragment(check, { '-': count })
  assert.deepEqual(result, isSafeInteger(count))
  const registry = createRegistry()
  const argv = [
    'query',
    'predicate',
    'Dock',
    '-f',
    'stock.json',
    '--expression',
    '-',
    '--tick',
    '0',
    '--emit',
    'value',
  ]
  const { command } = parseArgv(argv, registry, 'units')
  for (const [x, expected] of [
    [0, true],
    [-1, true],
    [1.5, false],
    [-0.5, false],
    [1 + Number.EPSILON, false],
    [Number.MIN_VALUE, false],
    [2 ** 53 - 1, true],
    [-(2 ** 53 - 1), true],
    [2 ** 53, false],
    [-(2 ** 53), false],
    [Number.MAX_VALUE, false],
  ] as const) {
    const source = game(entity('Dock', component('count', x)))
    const response = await execute(
      command,
      {
        project: '.',
        permissions: ['read', 'filesystem', 'execute'],
        stdin: async () => json(result),
        read: async (path) => {
          assert.equal(path, 'stock.json')
          return json(source)
        },
      },
      registry,
    )
    assert.ok(response.ok, json(response))
    const run = compileGame(source)
    const predicate = unwrap(run.predicate('Dock', isSafeInteger(count)))
    const world = run.create()
    try {
      assert.equal(response.value, expected, String(x))
      assert.equal(response.value, unwrap(predicate.evaluate(world)))
      assert.equal(world.read(ref('Dock', 'count')), x)
    } finally {
      world.dispose()
    }
  }
})

test('a positive whole number of pairs is a composition of conditions, without rounding fractional orders', async () => {
  const pairs = local('pairs')
  const whole = await fragment(check, { '-': pairs })
  const positive = await fragment(['create', 'predicate', 'above', '--stdin', '--value', '0'], {
    '-': pairs,
  })
  const combined = await fragment(['compose', 'predicate', 'and', '--stdin', '--with', 'whole.json'], {
    '-': positive,
    'whole.json': whole,
  })
  assert.deepEqual(combined, and(above(pairs, 0), isSafeInteger(pairs)))
  const body = withValue(
    pairs,
    divide(payload(), 2),
    ensure(conditionSchema.parse(combined), 'packing.incomplete'),
    emit('packed', pairs),
  )
  const source = game(entity('Dock', when(event('pair'), body)))
  const run = compileGame(source).create()
  try {
    assert.equal(run.send('pair', 8)[0].value, 4)
    for (const n of [7, -4, 0]) {
      const before = run.inspect()
      const refusal = run.trySend('pair', n)
      assert.ok(!refusal.ok)
      assert.equal(refusal.error.code, 'packing.incomplete')
      assert.deepEqual(run.inspect(), before)
    }
  } finally {
    run.dispose()
  }
  const yaml = processRun([...check, '--pass-through'], stringify(divide(count, 2)))
  assert.equal(yaml.status, 0, yaml.stderr)
  assert.deepEqual(JSON.parse(yaml.stdout), isSafeInteger(divide(count, 2)))
})

test('a unary check needs only its expression and never reads an extra operand', () => {
  for (const tail of [
    ['--value', '0'],
    ['--with', 'missing.json'],
  ])
    assert.equal(cli([...check, ...tail], 1, '{').error.code, 'input.conflict')
  const bad = cli(check, 1, json({ kind: 'ref', component: 2 }))
  assert.equal(bad.error.code, 'schema.invalid')
  assert.equal(bad.locations[0].file, '-')
})
