import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import { drive, joint, offset, slide, turn } from '../../../src/engine/animation/index.js'
import { quantity } from '../../../src/engine/units/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'

const create = ['create', 'joint-step']
const show = (...args: string[]) => cli([...create, ...args]).value
const registry = createRegistry()
const example = 'packages/cli/examples/walker.skeleton.yaml'
test('ordered offset, slide and turn declarations recreate the complete walker using the public constructors', () => {
  const shift = show('offset', '--xyz', '[0,0.08,0]', '--unit', 'm')
  const rise = show('slide', '--axis', 'y', '--drive', 'clearance', '--unit', 'm')
  const tilt = show('turn', '--axis', 'x', '--unit', 'deg', '--drive', 'pitch')
  assert.deepEqual(shift, offset('m', 0, 0.08, 0))
  assert.deepEqual(rise, slide('y', drive('clearance', 'm')))
  assert.deepEqual(tilt, turn('x', drive('pitch', 'deg')))
  const ankle = cli(
    ['create', 'joint', 'Ankle', '--stdin'],
    0,
    JSON.stringify([shift, rise, tilt]),
  ).value
  const toeOffset = processRun([
    ...create,
    'offset',
    '--unit',
    'm',
    '--xyz',
    '[0,-0.08,0.2]',
    '--pass-through',
  ])
  assert.equal(toeOffset.status, 0, toeOffset.stderr)
  const toe = cli(['create', 'joint', 'Toe', '--parent', 'Ankle', '--stdin'], 0, toeOffset.stdout).value
  assert.deepEqual(toe, joint('Toe', 'Ankle', offset('m', 0, -0.08, 0.2)))
  const walker = cli(
    ['create', 'skeleton', 'Walker', '--stdin', '--unit', 'm'],
    0,
    JSON.stringify([toe, ankle]),
  ).value
  assert.deepEqual(walker, parse(readFileSync(root + example, 'utf8')))
})
test('keep a unit expression and arbitrary axis unmodified until the completed skeleton is compiled', () => {
  const rotation = { kind: 'convert', source: quantity('deg', 90), to: 'rad' }
  const output = cli(
    [...create, 'turn', '--vector', '[0,2,0]', '--measure', '-'],
    0,
    JSON.stringify(rotation),
  ).value
  assert.deepEqual(output, { kind: 'turn', axis: [0, 2, 0], value: rotation })
  const fixed = show('slide', '--unit', 'm', '--axis', 'x', '--value', '1')
  assert.deepEqual(fixed, slide('x', quantity('m', 1)))
  const node = cli(['create', 'joint', 'Pivot', '--stdin'], 0, JSON.stringify([output, fixed])).value
  const base = cli(
    ['create', 'skeleton', 'World', '--stdin', '--unit', 'm'],
    0,
    JSON.stringify(node),
  ).value
  const transform = cli(
    ['query', 'skeleton', '--stdin', '--joint', 'Pivot'],
    0,
    JSON.stringify(base),
  ).value
  assert.ok(Math.abs(transform.position[0]) < 1e-12)
  assert.ok(Math.abs(transform.position[2] + 1) < 1e-12)
  const bad = cli(
    [...create, 'slide', '--axis', 'x', '--measure', '-'],
    1,
    JSON.stringify(quantity('s', 1)),
  )
  assert.equal(bad.error.code, 'unit.mismatch')
  assert.deepEqual(bad.locations[0].source, ['unit'])
})
test('step conditions restrict targets, dimensions, value sources and access to files before reading', async () => {
  const env = {
    project: '.',
    permissions: ['read'] as const,
    read: async () => assert.fail('read'),
    stdin: async () => assert.fail('stdin'),
  }
  const command = (words: string[]) => parseArgv([...create, ...words], registry, 'move').command
  const good = await execute(
    command(['turn', '--axis', 'x', '--unit', 'rad', '--value', '0']),
    env,
    registry,
  )
  assert.ok(good.ok)
  assert.deepEqual(good.value, turn('x', quantity('rad', 0)))
  const operands = ['turn', '--axis', 'y', '--measure', '-']
  const denied = await execute(command(operands), env, registry)
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
  for (const args of [
    ['offset', '--unit', 'm'],
    ['offset', '--xyz', '[0,1,0]', '--unit', 'rad'],
    ['slide', '--axis', 'x', '--drive', 'leg', '--unit', 'deg'],
    ['slide', '--axis', 'x', '--vector', '[1,2,3]', '--unit', 'm', '--value', '0'],
    ['turn', '--axis', 'x', '--unit', 'deg', '--drive', 'pitch', '--value', '1'],
    [...operands, '--unit', 'deg'],
  ]) {
    const result = await execute(
      command(args),
      { ...env, permissions: ['read', 'filesystem'] },
      registry,
    )
    assert.ok(!result.ok)
    assert.match(result.error.code, /^input\.(required|conflict)$/)
  }
  for (const [tail, expected] of [
    [['turn', '--unit', ''], 'deg\nrad\n'],
    [['--unit', 'rad', ''], 'turn\n'],
    [['--unit', 'cm', ''], 'offset\nslide\n'],
    [['turn', '--axis', 'x', '--vec'], '\n'],
  ] as const) {
    const result = processRun(['complete', '--', ...create, ...tail])
    assert.equal(result.stdout, expected)
  }
})
