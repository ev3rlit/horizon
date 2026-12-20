import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { compileVfx, emission, space, vfx } from '../../../src/engine/vfx/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'

const examples = 'packages/cli/examples/'
const args = ['emission', '-f', examples + 'deck.emission.json']
const create = ['create', 'emission', '--seed', '0']
const options = ['--space', 'Deck', '--position', '[1,2,3]', '--normal', '[0,3,4]']
const input = emission(space('Deck', 'm'), [1, 2, 3], [0, 3, 4], 0)
const dock = () =>
  cli([
    'query',
    'surface',
    '-f',
    examples + 'ramp.surface.json',
    '--point',
    examples + 'dock.point.json',
  ]).value
const recipe = compileVfx(vfx('Empty'))

test('build an emission from vectors and keep the original inputs separate from the launch normal', () => {
  const data = processRun([...create, ...options, '--read-only', '--pass-through'])
  assert.equal(data.status, 0, data.stderr)
  assert.equal(data.stderr, '')
  assert.deepEqual(JSON.parse(data.stdout), input)
  const expected = unwrap(recipe.spawn(input))
  const read = cli(['inspect', 'emission', '--stdin'], 0, data.stdout)
  assert.deepEqual(read.value, { input, normal: expected.normal })
  assert.notDeepEqual(read.value.normal, input.normal)
  const valid = cli(['validate', 'emission', '--stdin'], 0, stringify(input))
  assert.deepEqual(valid.value, { valid: true, space: input.space, seed: 0 })
  const forwarded = processRun(['validate', 'emission', '--stdin', '--pass-through'], data.stdout)
  assert.equal(forwarded.status, 0, forwarded.stderr)
  assert.deepEqual(JSON.parse(forwarded.stdout), input)
  assert.equal(cli(['validate', ...args]).value.seed, 1234)
  const upper = cli(['compose', ...args, '--seed', '4294967295']).value
  assert.equal(upper.seed, 0xffffffff)
  assert.equal(cli(['inspect', ...args]).value.input.seed, 1234)
})
test('a sampled surface flows through emission into a VFX frame with no coordinate conversion', () => {
  const point = dock()
  const expected = emission(point.space, point.position, point.normal, 41)
  const built = processRun(
    ['create', 'emission', '--point', '-', '--seed', '41', '--pass-through'],
    JSON.stringify(point),
  )
  assert.equal(built.status, 0, built.stderr)
  assert.deepEqual(JSON.parse(built.stdout), expected)
  assert.deepEqual(
    cli(['compose', ...args, '--point', '-', '--seed', '41'], 0, stringify(point)).value,
    expected,
  )
  assert.deepEqual(cli(['compose', ...args, '--point', '-'], 0, stringify(point)).value, {
    ...expected,
    seed: 1234,
  })
  const file = examples + 'spray.vfx.yaml'
  const frame = cli(
    ['query', 'vfx', '-f', file, '--emission', '-', '--at', '250ms'],
    0,
    built.stdout,
  ).value
  const plan = compileVfx(parse(readFileSync(root + file, 'utf8')))
  assert.deepEqual(frame, unwrap(unwrap(plan.spawn(expected)).read(0.25)))
  assert.equal(frame.space.id, 'Dock')
  assert.ok(frame.layers[0].points[0].position[0] < point.position[0])
})
test('invalid normals, units and conflicting flags keep their input address', () => {
  const { seed, ...point } = input
  const bad = { ...point, normal: [0, 0, 0] }
  for (const op of ['create', 'compose']) {
    const args =
      op === 'create' ? create : ['compose', 'emission', '-f', examples + 'deck.emission.json']
    const zero = cli([...args, '--point', '-'], 1, stringify(bad))
    assert.equal(zero.error.code, 'vfx.normal')
    assert.deepEqual(zero.locations[0].source, ['normal'])
    assert.equal(zero.locations[0].file, '-')
    const cm = cli([...args, '--point', '-'], 1, stringify({ ...point, space: space('Deck', 'cm') }))
    assert.deepEqual(cm.locations[0].source, ['space', 'unit'])
  }
  const invalid = cli(['validate', 'emission', '--stdin'], 1, stringify({ ...bad, seed }))
  assert.equal(invalid.error.code, 'vfx.normal')
  assert.deepEqual(invalid.locations[0].source, ['normal'])
  assert.equal(cli([...create, ...options.slice(0, -1), '[0,0,0]'], 1).error.code, 'vfx.normal')
  assert.equal(cli(['compose', 'emission', '--stdin', '--point', '-'], 1).error.code, 'input.conflict')
  for (const argv of [
    create,
    [...create, ...options, '--point', '-'],
    [...create, ...options.slice(0, -1), '[1,2]'],
    ['compose', ...args],
    ...['4294967296', '-1', '3.2'].map((x) => ['create', 'emission', ...options, '--seed', x]),
  ])
    assert.equal(cli([...argv, '--emit-command'], 1).ok, false)
})
test('only the file form asks for filesystem access and it checks permission before reading', async () => {
  const registry = createRegistry()
  const host = {
    project: '.',
    permissions: ['read'] as const,
    read: async () => assert.fail(),
    stdin: async () => assert.fail(),
  }
  const call = (flags: string[]) =>
    execute(parseArgv([...create, ...flags], registry, 'create-hit').command, host, registry)
  const value = await call(options)
  if (!value.ok) assert.fail(value.error.code)
  assert.deepEqual(value.value, input)
  const locked = await call(['--point', '-'])
  if (locked.ok) assert.fail()
  assert.equal(locked.error.code, 'permission.denied')
})
