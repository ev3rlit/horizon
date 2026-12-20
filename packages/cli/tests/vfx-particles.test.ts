import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { compileVfx, emission, space, stationary } from '../../../src/engine/vfx/index.js'
import { quantity, range } from '../../../src/engine/units/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { processRun, root } from './process.js'
import { project } from './sessions.js'

const guide = 'packages/cli/examples/spray.vfx.yaml'
const motion = [
  'create',
  'vfx-motion',
  'spray',
  '--count',
  '3',
  '--speed',
  '-',
  '--spread',
  'angle.json',
  '--acceleration',
  'pull.yaml',
]
const paint = [
  'create',
  'vfx-appearance',
  '--shape',
  'disc',
  '--color',
  '#ddeeff',
  '--radius',
  '-',
  '--opacity',
  'fade.yaml',
]
const layer = ['create', 'vfx-layer', 'water', '--motion', '-', '--appearance', 'paint.json']
const attach = ['compose', 'vfx-layer', '--stdin']
const hit = emission(space('Deck', 'm'), [2, 0.03, -1], [0, 1, 0], 1234)
const speed = quantity('m/s', 3)
async function inputs(dir: string) {
  const expected = parse(await readFile(root + guide, 'utf8'))
  const {
    parts: [wave, water],
  } = expected
  await writeFile(join(dir, 'angle.json'), JSON.stringify(quantity('deg', 0)))
  await writeFile(join(dir, 'pull.yaml'), stringify(quantity('m/s2', -9.81)))
  await writeFile(join(dir, 'fade.yaml'), stringify(water.appearance.opacity))
  return { expected, wave, water }
}
test('compose a spray and delayed ripple from quantities, independent tracks and a stationary preset', async (t) => {
  const { dir, call } = await project(t)
  const { expected, wave, water } = await inputs(dir)
  assert.deepEqual(call(['create', 'vfx-motion', 'stationary']).value, stationary())
  const moving = call(motion, 0, JSON.stringify(speed)).value
  assert.deepEqual(moving, water.motion)
  const disc = call(paint, 0, stringify(water.appearance.radius)).value
  assert.deepEqual(disc, water.appearance)
  await writeFile(join(dir, 'paint.json'), JSON.stringify(disc))
  const drops = call(layer, 0, JSON.stringify(moving)).value
  assert.deepEqual(drops, water)
  const start = call(['create', 'vfx-layer', 'ripple', '--preset', 'shockwave']).value
  const later = call([...attach, '--after', 'water', '--delay', '10ms'], 0, stringify(start)).value
  assert.deepEqual(later, wave)
  const built = call(['create', 'vfx', 'Spray', '--with', '-'], 0, JSON.stringify([later, drops])).value
  assert.deepEqual(built, expected)
  const reference = unwrap(compileVfx(expected).spawn(hit))
  await writeFile(join(dir, 'hit.json'), JSON.stringify(hit))
  for (const at of [0.25, 0.5, 0.51, 0.83]) {
    const frame = call(
      ['query', 'vfx', '--stdin', '--emission', 'hit.json', '--at', String(at)],
      0,
      JSON.stringify(built),
    ).value
    assert.deepEqual(frame, unwrap(reference.read(at)))
  }
})
test('a speed range stays a range and applying timing twice preserves earlier dependencies and delays', async (t) => {
  const { call, dir } = await project(t)
  const { wave } = await inputs(dir)
  const rangeSpeed = range('m/s', 1, 4)
  assert.deepEqual(call(motion, 0, stringify(rangeSpeed)).value.speed, rangeSpeed)
  const delayed = call([...attach, '--delay', '0.02'], 0, stringify(wave)).value
  const applied = call([...attach, '--after', 'spark'], 0, stringify(delayed)).value
  assert.deepEqual(applied.after, ['water', 'spark'])
  assert.deepEqual(applied.delays, [0.01, 0.02])
  const unresolved = call(['create', 'vfx', 'Splash', '--with', '-'], 1, stringify(applied))
  assert.equal(unresolved.error.code, 'vfx.dependency')
  assert.deepEqual(unresolved.locations[0].source, ['after', 0])
})
test('physical diagnostics locate the speed, angle, acceleration, radius, opacity and complete operands', async (t) => {
  const { call, dir } = await project(t)
  const { water } = await inputs(dir)
  function check(
    answer: ReturnType<typeof call>,
    code: string,
    file: string,
    path: (string | number)[],
  ) {
    assert.equal(answer.error.code, code)
    assert.equal(answer.locations[0].file, file)
    assert.deepEqual(answer.locations[0].source, path)
  }
  check(call(motion, 1, stringify(quantity('m', 1))), 'unit.mismatch', '-', ['unit'])
  check(call(motion, 1, stringify(range('m/s', 5, 1))), 'unit.range', '-', ['max'])
  await writeFile(join(dir, 'angle.json'), JSON.stringify(quantity('deg', 181)))
  check(call(motion, 1, stringify(speed)), 'vfx.angle', 'angle.json', [])
  await writeFile(join(dir, 'angle.json'), JSON.stringify(quantity('rad', 0.5)))
  await writeFile(join(dir, 'pull.yaml'), stringify(quantity('m/s', 1)))
  check(call(motion, 1, stringify(speed)), 'unit.mismatch', 'pull.yaml', ['unit'])
  const radius = water.appearance.radius
  check(call(paint, 1, stringify({ ...radius, mode: 'loop' })), 'vfx.loop', '-', ['mode'])
  await writeFile(join(dir, 'fade.yaml'), stringify(radius))
  check(call(paint, 1, stringify(radius)), 'unit.mismatch', 'fade.yaml', ['unit'])
  await writeFile(join(dir, 'paint.json'), JSON.stringify(water.appearance))
  const bad = { ...water.motion, spread: quantity('deg', -1) }
  check(call(layer, 1, stringify(bad)), 'vfx.angle', '-', ['spread'])
  await writeFile(
    join(dir, 'paint.json'),
    JSON.stringify({ ...water.appearance, radius: { ...radius, mode: 'loop' } }),
  )
  check(call(layer, 1, stringify(water.motion)), 'vfx.loop', 'paint.json', ['radius', 'mode'])
  assert.equal(call([...attach, '--delay', '200ns'], 1, stringify(water)).error.code, 'time.invalid')
  const flag = call([...attach, '--delay', '0.0000002'], 1, stringify(water))
  assert.equal(flag.error.code, 'vfx.precision')
  assert.equal(flag.locations, undefined)
  check(
    call([...attach, '--delay', '10ms'], 1, stringify({ ...water, delays: [2e-7] })),
    'vfx.precision',
    '-',
    ['delays', 0],
  )
})
test('ambiguous layer sources and incompatible motion options are rejected before reading, including in emitted requests', async (t) => {
  const { call, flags } = await project(t)
  for (const args of [
    layer.slice(0, 3),
    layer.slice(0, 5),
    [...layer, '--preset', 'dust'],
    [...layer, '--count', '2'],
    motion.slice(0, -2),
    ['create', 'vfx-motion', 'stationary', '--count', '3'],
    attach,
  ])
    assert.equal(call([...args, '--emit-command'], 1).ok, false)
  assert.equal(call([...layer.slice(0, -1), '-'], 1).error.code, 'input.conflict')
  assert.equal(
    processRun([
      'complete',
      ...flags,
      '--',
      'create',
      'vfx-layer',
      'mist',
      '--count',
      '4',
      '--preset',
      '',
    ]).stdout,
    'dust\nsparks\n',
  )
  const registry = createRegistry()
  const env = {
    project: '.',
    permissions: ['read'] as const,
    read: async () => assert.fail(),
    stdin: async () => assert.fail(),
  }
  for (const args of [motion, paint, layer]) {
    const response = await execute(parseArgv(args, registry, 'denied').command, env, registry)
    if (response.ok) assert.fail()
    assert.equal(response.error.code, 'permission.denied')
  }
})
