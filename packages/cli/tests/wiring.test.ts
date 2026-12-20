import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import {
  atTick,
  bind,
  cadence,
  convert,
  inlet,
  reframe,
  remap,
  signal,
  signalSchema,
  wire,
  signals,
  compileSignals,
} from '../../../src/engine/signals/index.js'
import { compileMeter, compileMotion } from '../../../src/engine/domains/index.js'
import { frequency, game, ref, entity, component } from '../../../src/engine/composition/index.js'
import { normalized, accelerationRange, range, quantity } from '../../../src/engine/units/index.js'
import { project } from './sessions.js'
import { cli, root, processRun } from './process.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'

const read = (name: string) => parse(readFileSync(root + 'packages/cli/examples/' + name, 'utf8'))
const audio = compileMeter(read('music.meter.yaml'))
const stone = compileMotion(read('stone.motion.yaml'))
const { amplitude } = audio
const { gravity } = stone
const transfer = { from: normalized(), to: accelerationRange(2, 20) }
const driver = remap(atTick(gravity.clock, amplitude), transfer.from, transfer.to)
const link = bind(gravity, driver)
const scene = game(audio.entity, stone.entity)
const board = wire('Link', link)
const linked = signals('Link', scene, link)
const connect = [
  'connect',
  'port',
  '--stdin',
  '--target',
  'gravity.json',
  '--sample',
  '--remap',
  'transfer.yaml',
]
const json = (value: unknown) => JSON.stringify(value, null, 2)
test('connect actual meter and motion endpoints and reuse the same binding in a standalone game and a scenario', async (t) => {
  const { dir, flags, call } = await project(t)
  await writeFile(join(dir, 'gravity.json'), json(gravity))
  await writeFile(join(dir, 'transfer.yaml'), stringify(transfer))
  await writeFile(join(dir, 'fall.json'), json(scene))
  const raw = processRun([...connect, ...flags, '--pass-through', '--read-only'], json(amplitude))
  assert.equal(raw.status, 0, raw.stderr + raw.stdout)
  assert.deepEqual(JSON.parse(raw.stdout), link)
  const wiring = call(['create', 'wiring', 'Link', '--stdin'], 0, raw.stdout).value
  assert.deepEqual(wiring, board)
  assert.deepEqual(wiring, read('fall.scenario.yaml').wiring)
  const target = ['wiring', '--stdin', '--game', 'fall.json']
  assert.deepEqual(call(['validate', ...target], 0, json(wiring)).value, {
    kind: 'wiring',
    id: 'Link',
    valid: true,
    links: 1,
  })
  assert.deepEqual(call(['compile', ...target, '--emit', 'signals'], 0, json(wiring)).value, linked)
  assert.deepEqual(call(['compile', ...target], 0, json(wiring)).value, compileSignals(linked).game.ir)
  assert.deepEqual(
    call(['create', 'signals', 'Link', '--stdin', '--game', 'fall.json'], 0, raw.stdout).value,
    linked,
  )
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'fall.json'), 'utf8')), scene)
})
test('compose transforms in file order, then use a shared cadence and preserve unit conversions and coordinate direction', async (t) => {
  const { call, dir } = await project(t)
  const physics = cadence('physics', frequency(2))
  const from = signal(ref('Hill', 'elevation'), range('cm', 0, 400), physics, 'ground')
  const above = convert(from, 'm')
  const depth = reframe(above, 'ground', 'water', quantity('m', 5), -1)
  const into = inlet(ref('Dock', 'depth'), range('m', 1, 5), physics, 'water')
  const scene = game(entity('Hill', component('elevation', 200)), entity('Dock', component('depth', 1)))
  await writeFile(join(dir, 'raw.json'), json(from))
  await writeFile(join(dir, 'scaled.json'), json(above))
  await writeFile(join(dir, 'depth.json'), json(into))
  await writeFile(join(dir, 'ground.json'), json(scene))
  const compose = ['compose', 'port', '--with', '-', '-f']
  assert.deepEqual(call([...compose, 'raw.json'], 0, json(depth.steps)).value, depth)
  assert.deepEqual(call([...compose, 'scaled.json'], 0, stringify(depth.steps[1])).value, depth)
  const result = call(['connect', 'port', '--stdin', '--target', 'depth.json'], 0, json(depth)).value
  assert.deepEqual(result, bind(into, depth))
  const wired = call(
    ['create', 'signals', 'Water', '--game', 'ground.json', '--stdin'],
    0,
    json(result),
  ).value
  assert.equal(
    call(['simulate', 'signals', '--stdin', '--at', '500ms'], 0, json(wired)).value.state.values[
      'Dock.depth'
    ],
    3,
  )
  assert.deepEqual(
    call(['get', 'schema', 'signal-step']).value,
    z.toJSONSchema(signalSchema.shape.steps.element, { io: 'input' }),
  )
})
test('unbound groups preserve ordering and defer semantic checks to the supplied game, with exact source attribution', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'board.json'), json(board))
  await writeFile(join(dir, 'fall.json'), json(scene))
  const append = ['compose', 'wiring', '-f', 'board.json', '--with', '-']
  const duplicate = call(append, 0, json([link])).value
  assert.deepEqual(duplicate, wire(board, link))
  assert.deepEqual(call(append, 0, '[]').value, board)
  const validate = ['validate', 'wiring', '--stdin', '--game', 'fall.json']
  const denied = call(validate, 1, json(duplicate))
  assert.equal(denied.error.code, 'signal.writer')
  assert.deepEqual(denied.locations[0].source, ['bindings', 1, 'target', 'ref'])
  const broken = structuredClone(scene)
  broken.entities[1].components[2].port!.range.max = 19
  const bad = call(['compile', 'wiring', '-f', 'board.json', '--game', '-'], 1, json(broken))
  assert.equal(bad.error.code, 'signal.contract')
  assert.equal(bad.locations[0].file, 'board.json')
  assert.deepEqual(bad.locations[0].source, ['bindings', 0, 'target', 'range', 'max'])
  const badGame = structuredClone(scene)
  badGame.entities[0].components[0].port!.range.max = 2
  const fromGame = call(['compile', 'wiring', '-f', 'board.json', '--game', '-'], 1, json(badGame))
  assert.equal(fromGame.error.code, 'signal.contract')
  assert.equal(fromGame.locations[0].file, 'board.json')
  const syntax = call(
    ['compile', 'wiring', '-f', 'board.json', '--game', '-'],
    1,
    json({ ...scene, systems: 'no' }),
  )
  assert.equal(syntax.locations[0].file, '-')
  assert.deepEqual(syntax.locations[0].source, ['systems'])
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'board.json'), 'utf8')), board)
})
test('no implicit conversion, default sampling, duplicate stdin consumer or truncated step list', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'gravity.json'), json(gravity))
  await writeFile(join(dir, 'fall.json'), json(scene))
  await writeFile(join(dir, 'driver.json'), json(amplitude))
  const link = call(['connect', 'port', '--stdin', '--target', 'gravity.json'], 0, json(amplitude)).value
  assert.deepEqual(link.signal, amplitude)
  const rejected = call(['create', 'signals', 'Link', '--game', 'fall.json', '--stdin'], 1, json(link))
  assert.equal(rejected.error.code, 'unit.mismatch')
  await writeFile(join(dir, 'transfer.yaml'), stringify(transfer))
  const unsampled = call(
    connect.filter((arg) => arg !== '--sample'),
    0,
    json(amplitude),
  ).value
  assert.deepEqual(unsampled.signal, remap(amplitude, transfer.from, transfer.to))
  const clock = call(['create', 'signals', 'Link', '--game', 'fall.json', '--stdin'], 1, json(unsampled))
  assert.equal(clock.error.code, 'signal.clock')
  const invalid = call(
    ['compose', 'port', '-f', 'driver.json', '--with', '-'],
    1,
    json([
      { kind: 'sample', clock: gravity.clock },
      { kind: 'convert', to: 'bogus' },
    ]),
  )
  assert.equal(invalid.locations[0].file, '-')
  assert.deepEqual(invalid.locations[0].source, [1, 'to'])
  const long = Array(17).fill(driver.steps[0])
  const overflow = call(['compose', 'port', '-f', 'driver.json', '--with', '-'], 1, json(long))
  assert.equal(overflow.error.code, 'schema.invalid')
  assert.deepEqual(overflow.error.path, ['steps'])
  assert.equal(cli(['connect', 'port', '--stdin', '--target', '-'], 1).error.code, 'input.conflict')
  assert.equal(cli(['create', 'wiring', 'Link', '--stdin'], 1, '[]').error.code, 'schema.invalid')
  assert.equal(cli(['compile', 'wiring', '--stdin', '--game', '-'], 1).error.code, 'input.conflict')
})
test('registered SDK connects once per operand, before any execution or filesystem side effect', async () => {
  const registry = createRegistry()
  const { command } = parseArgv(connect, registry, 'music')
  const calls: string[] = []
  const result = await execute(
    command,
    {
      project: '.',
      permissions: ['read', 'filesystem'],
      read: async (path) => {
        calls.push(path)
        return path === 'gravity.json' ? json(gravity) : stringify(transfer)
      },
      stdin: async () => {
        calls.push('-')
        return json(amplitude)
      },
    },
    registry,
  )
  assert.ok(result.ok, json(result))
  assert.deepEqual(result.value, link)
  assert.deepEqual(calls.sort(), ['-', 'gravity.json', 'transfer.yaml'])
})
