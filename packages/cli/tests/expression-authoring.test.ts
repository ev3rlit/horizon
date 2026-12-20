import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse } from 'yaml'
import {
  above,
  add,
  and,
  atLeast,
  below,
  divide,
  equals,
  gameTick,
  gameTime,
  magnitude,
  maximum,
  minimum,
  multiply,
  not,
  or,
  payload,
  ref,
  related,
  seconds,
  sine,
  squareRoot,
} from '../../../src/engine/composition/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root, scout } from './process.js'
import { project } from './sessions.js'

const registry = createRegistry()
const json = (value: unknown) => JSON.stringify(value)
const literal = ['create', 'formula']
const formula = ['compose', 'formula']
const compare = ['create', 'predicate']
const combine = ['compose', 'predicate']
async function service(argv: string[], data?: unknown) {
  let reads = 0
  const result = await execute(
    parseArgv(argv, registry, 'expressions').command,
    {
      project: '.',
      permissions: data === undefined ? ['read'] : ['read', 'filesystem'],
      read: async () => assert.fail('file'),
      stdin: async () => {
        reads++
        return json(data)
      },
    },
    registry,
  )
  assert.ok(result.ok, json(result))
  assert.equal(reads, data === undefined ? 0 : 1)
  return result.value
}
test('expression primitives are public engine data, with no file access for leaf builders', async () => {
  for (const [args, expected] of [
    [['ref', 'health'], ref('health')],
    [['ref', 'Tower.health'], ref('Tower', 'health')],
    [['ref', 'health', '--via', 'guard'], related('guard', 'health')],
    [['literal', '--value', '-2.75'], -2.75],
    [['payload'], payload()],
    [['payload', 'after'], payload('after')],
    [['game-time'], gameTime()],
    [['game-tick'], gameTick()],
    [['sine', '500ms', '--phase', '0.5'], sine(seconds(0.5), 0.5)],
  ] as const)
    assert.deepEqual(await service([...literal, ...args]), expected)
  assert.deepEqual(cli([...literal, 'literal', '--value', '0']).value, 0)
  const selected = processRun(['complete', '--', ...literal, '--via', 'parent', ''])
  assert.equal(selected.stdout, 'ref\n')
})

test('calculation and Boolean constructors can be nested and round-trip through both formula schemas', async () => {
  const x = ref('fuel')
  for (const [mode, op] of [
    ['add', add],
    ['multiply', multiply],
    ['divide', divide],
    ['min', minimum],
    ['max', maximum],
    ['magnitude', magnitude],
  ] as const)
    assert.deepEqual(await service([...formula, mode, '--stdin', '--value', '-2'], x), op(x, -2))
  assert.deepEqual(await service([...formula, 'square-root', '--stdin'], x), squareRoot(x))
  for (const [mode, op] of [
    ['above', above],
    ['below', below],
    ['equals', equals],
    ['at-least', atLeast],
  ] as const)
    assert.deepEqual(await service([...compare, mode, '--stdin', '--value', '0'], x), op(x, 0))
  const ok = await service([...compare, 'above', '--stdin', '--value', '0'], x)
  const other = equals(ref('delay'), 1)
  for (const [mode, op] of [
    ['and', and],
    ['or', or],
  ] as const) {
    const group = await service([...combine, mode, '--stdin'], [ok, other])
    assert.deepEqual(group, op(above(x, 0), other))
    const denied = await service([...combine, 'not', '--stdin'], group)
    assert.deepEqual(denied, not(op(above(x, 0), other)))
    assert.deepEqual(
      await service(['validate', 'predicate', '--stdin', '--pass-through'], denied),
      denied,
    )
  }
  assert.deepEqual(
    await service(['validate', 'formula', '--stdin', '--pass-through'], divide(4, x)),
    divide(4, x),
  )
})

test('operands share one read inside a request and an overfull group points to the appended source', async () => {
  let n = 0
  const load = async () => json(++n)
  const cmd = parseArgv(
    [...formula, 'add', '-f', 'distance.json', '--with', 'distance.json'],
    registry,
    'motion',
  ).command
  for (const expected of [1, 2]) {
    const res = await execute(
      cmd,
      { project: '.', permissions: ['read', 'filesystem'], read: load },
      registry,
    )
    assert.ok(res.ok)
    assert.deepEqual(res.value, add(expected, expected))
    assert.equal(n, expected)
  }
  const p = above(ref('health'), 0)
  const group = parseArgv(
    [...combine, 'and', '-f', 'checks.json', '--with', 'one.json'],
    registry,
    'limit',
  ).command
  const failed = await execute(
    group,
    {
      project: '.',
      permissions: ['read', 'filesystem'],
      read: async (file) => json(file === 'checks.json' ? Array(64).fill(p) : p),
    },
    registry,
  )
  assert.ok(!failed.ok)
  assert.equal(failed.error.code, 'schema.invalid')
  assert.deepEqual(failed.error.path, ['conditions'])
  assert.equal(failed.locations?.[0].file, 'one.json')
  assert.deepEqual(failed.locations?.[0].source, [])
})
test('a selected scalar comes from the saved session without replacing its revision', async (t) => {
  const { create, session, call, content } = await project(t)
  call(create)
  const before = await content()
  const query = (kind: string, expression: unknown) =>
    call(
      ['query', kind, 'Scout', ...session, '--expression', '-', '--emit', 'value', '--read-only'],
      0,
      json(expression),
    ).value
  assert.equal(query('formula', gameTick()), 5000000)
  assert.equal(query('predicate', below(ref('speed'), 4)), false)
  assert.equal(await content(), before)
})

test('assemble both expedition queries through the CLI and return raw scalar values at a replay tick', async (t) => {
  const { dir, call, flags } = await project(t)
  const save = async (name: string, value: unknown) => writeFile(join(dir, name), json(value))
  const part = (name: string) => call([...literal, 'ref', name]).value
  await save('rate.json', part('speed'))
  const ratio = call(
    [...formula, 'divide', '--stdin', '--with', 'rate.json'],
    0,
    json(part('warmth')),
  ).value
  await save('check.json', part('pace'))
  const slow = call([...compare, 'below', '-f', 'rate.json', '--with', 'check.json']).value
  const cold = call([...compare, 'equals', '--stdin', '--value', '0'], 0, json(part('insulation'))).value
  await save('slow.json', slow)
  const filter = call([...combine, 'and', '-f', 'slow.json', '--with', '-'], 0, json(cold)).value
  const source = (name: string) => parse(readFileSync(join(root, 'packages/cli/examples', name), 'utf8'))
  assert.deepEqual(ratio, source('scout.formula.yaml'))
  assert.deepEqual(filter, source('cold.predicate.yaml'))
  const query = (kind: string, tick: number, expr: unknown) => {
    const response = processRun(
      [
        'query',
        kind,
        'Scout',
        '-f',
        'game.yaml',
        '--replay',
        'inputs.json',
        '--tick',
        String(tick),
        '--expression',
        '-',
        '--emit',
        'value',
        '--pass-through',
        ...flags,
      ],
      json(expr),
    )
    assert.equal(response.status, 0, response.stderr + response.stdout)
    assert.equal(response.stderr, '')
    return JSON.parse(response.stdout)
  }
  assert.equal(query('formula', 5500000, ratio), 12.5)
  assert.equal(query('predicate', 5000000, filter), false)
  assert.equal(query('predicate', 5500000, filter), true)
  assert.equal(
    call(
      [
        'get',
        'entities',
        '-f',
        'game.yaml',
        '--replay',
        'inputs.json',
        '--at',
        '5.5s',
        '--predicate',
        '-',
      ],
      0,
      json(filter),
    ).value.matched,
    1,
  )
})

test('conditional operands fail before I/O, nested data stays located, and the game owns semantic checks', async (t) => {
  const { dir, call } = await project(t)
  for (const [args, code] of [
    [[...literal, 'literal'], 'input.required'],
    [[...literal, 'ref', 'Tower.health', '--via', 'guard'], 'input.conflict'],
    [[...literal, 'game-time', 'junk'], 'input.conflict'],
    [[...literal, 'payload', '--phase', '3'], 'input.conflict'],
    [[...formula, 'add', '-f', 'missing'], 'input.required'],
    [[...formula, 'square-root', '-f', 'missing', '--value', '1'], 'input.conflict'],
    [[...compare, 'above', '-f', 'missing', '--value', '1', '--with', '-'], 'input.conflict'],
    [[...compare, 'equals', '--stdin', '--with', '-'], 'input.conflict'],
    [[...combine, 'not', '-f', 'missing', '--with', '-'], 'input.conflict'],
  ] as const) {
    const failure = await execute(
      parseArgv([...args], registry, 'invalid').command,
      {
        project: '.',
        permissions: ['read', 'filesystem'],
        read: async () => assert.fail('file'),
        stdin: async () => assert.fail('stdin'),
      },
      registry,
    )
    assert.ok(!failure.ok)
    assert.equal(failure.error.code, code, json(args))
  }
  await writeFile(join(dir, 'bad.yaml'), 'kind: ref\ncomponent: 1\n')
  const bad = call([...formula, 'add', '--stdin', '--with', 'bad.yaml'], 1, json(ref('health')))
  assert.equal(bad.locations[0].file, 'bad.yaml')
  assert.equal(call([...literal, 'sine', '0s'], 1).error.code, 'schema.invalid')
  const impossible = call([...formula, 'divide', '--stdin', '--value', '0'], 0, '1').value
  const failed = cli(['query', 'formula', ...scout.slice(2), '--expression', '-'], 1, json(impossible))
  assert.equal(failed.error.code, 'math.divideByZero')
  assert.equal(failed.error.phase, 'compile')
})
