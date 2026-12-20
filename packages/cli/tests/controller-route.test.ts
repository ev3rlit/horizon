import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import {
  block,
  compileController,
  controller,
  point,
  post,
  slide,
  space,
  stop,
} from '../../../src/engine/physics/index.js'
import { quantity } from '../../../src/engine/units/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { unwrap } from '../src/protocol.js'
import { cli, processRun, root } from './process.js'

const deck = 'packages/cli/examples/deck.controller.yaml'
const route = 'packages/cli/examples/deck.path.yaml'
const raw = readFileSync(root + deck, 'utf8')
const ir = parse(raw)
const at = (x: number, z: number) => point(space('Deck', 'm'), x, z)
const trail = [at(1, 2), at(5, 4), at(1, 4), at(1, 4)]
const run = ['simulate', 'controller', '-f', deck, '--input']
const pipe = [...run, '-']

test('continue at the reached point after sliding and keep a repeated goal in the trace', () => {
  const result = cli(pipe, 0, JSON.stringify(trail)).value
  const plan = compileController(ir)
  const slide = unwrap(plan.move(trail[0], trail[1]))
  const back = unwrap(plan.move(at(2.75, 4), trail[2]))
  const rest = unwrap(plan.move(trail[2], trail[3]))
  assert.deepEqual(result, {
    id: 'Visitor',
    origin: trail[0],
    position: trail[3],
    distance: Math.hypot(1.75, 0.875) + 1.125 + 1.75,
    steps: [slide, back, rest].map((movement, i) => ({ target: trail[i + 1], movement })),
  })
  const fromFile = [...run, route, '--emit']
  assert.deepEqual(cli([...fromFile, 'route']).value, result)
  assert.deepEqual(cli([...fromFile, 'states']).value, ['slid', 'arrived', 'arrived'])
  assert.deepEqual(cli([...fromFile, 'position']).value, trail[3])
  assert.deepEqual(cli([...fromFile, 'distance']).value, result.distance)
  assert.deepEqual(cli([...fromFile, 'contacts']).value, [
    {
      step: 0,
      leg: 0,
      id: 'screen',
      source: ['parts', 0, 'parts', 3, 'obstacle'],
      point: at(3, 2.875),
      normal: [-1, 0],
    },
  ])
  const positions = processRun([...fromFile, 'positions', '--pass-through'])
  assert.equal(positions.status, 0, positions.stderr)
  assert.deepEqual(JSON.parse(positions.stdout), [trail[0], slide.position, trail[2], trail[3]])
  assert.deepEqual(cli([...pipe, '--emit', 'position'], 0, positions.stdout).value, trail[3])
})
test('reject a late error at the target and point to both sources of an initial overlap', () => {
  const points = [...trail, point(space('Harbour', 'm'), 1, 4)]
  const rejected = cli(pipe, 1, stringify(points, { aliasDuplicateObjects: false }))
  assert.deepEqual(rejected.observed, { step: 3 })
  assert.equal(rejected.error.path[0], 'to')
  assert.deepEqual(rejected.locations[0].source.slice(0, 2), [4, 'space'])
  assert.equal(rejected.value, undefined)
  const overlap = cli(pipe, 1, JSON.stringify([at(3, 2), at(1, 2)]))
  assert.equal(overlap.error.code, 'controller.overlap')
  assert.deepEqual(overlap.error.path, ['from'])
  assert.deepEqual(
    overlap.locations.map(({ file, source }: { file: string; source: unknown[] }) => [file, source]),
    [
      ['-', [0]],
      [deck, ['parts', 0, 'parts', 3, 'obstacle']],
    ],
  )
  const missing = cli(pipe, 1, JSON.stringify([trail[0]]))
  assert.equal(missing.locations[0].file, '-')
  assert.equal(
    cli(['simulate', 'controller', '--stdin', '--input', '-'], 1, '').error.code,
    'input.conflict',
  )
})
test('preserve multi-leg contacts and continue after exhausting the slide limit', async () => {
  const registry = createRegistry()
  const metre = (m: number) => quantity('m', m)
  const plan = compileController(
    controller(
      'Limited',
      space('Deck', 'm'),
      metre(0.5),
      slide(1),
      block('wall', at(0, -5), at(0, 5)),
      post('post', at(-0.2, 2), metre(0.3)),
    ),
  )
  const points = [at(-1, -3), at(1, 3), at(-2, 1)]
  const env = {
    project: '.',
    permissions: ['read', 'filesystem', 'execute'] as const,
    read: async (file: string) => JSON.stringify(file === deck ? plan.ir : points),
  }
  const invoke = async (emit: string) => {
    const { command } = parseArgv([...run, 'walk.json', '--emit', emit], registry, 'walk')
    const report = await execute(command, env, registry)
    assert.ok(report.ok)
    return report.value
  }
  const first = unwrap(plan.move(points[0], points[1]))
  assert.equal(first.state, 'limit')
  const second = unwrap(plan.move(first.position, points[2]))
  assert.deepEqual(await invoke('states'), ['limit', 'arrived'])
  assert.deepEqual(await invoke('positions'), [points[0], first.position, second.position])
  assert.deepEqual(
    await invoke('contacts'),
    first.legs.flatMap(
      ({ hit }, leg) => hit?.contacts.map((contact) => ({ step: 0, leg, ...contact })) ?? [],
    ),
  )
})
test('apply stop independently per target, check permissions before reading and cancel longer routes', async () => {
  const registry = createRegistry()
  const { command } = parseArgv([...run, 'walk.json'], registry, 'walk')
  const reads: string[] = []
  const controller = new AbortController()
  const env = {
    project: '.',
    permissions: ['read', 'filesystem', 'execute'] as const,
    read: async (file: string) => {
      reads.push(file)
      return file === deck ? JSON.stringify({ ...ir, response: stop() }) : JSON.stringify(trail)
    },
  }
  const denied = await execute(command, { ...env, permissions: ['read', 'filesystem'] }, registry)
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
  assert.deepEqual(reads, [])
  const walked = await execute(command, env, registry)
  assert.ok(walked.ok)
  assert.deepEqual(reads, [deck, 'walk.json'])
  const plan = compileController({ ...ir, response: stop() })
  const first = unwrap(plan.move(trail[0], trail[1]))
  const second = unwrap(plan.move(first.position, trail[2]))
  assert.equal(first.state, 'blocked')
  assert.deepEqual((walked.value as { steps: unknown[] }).steps.slice(0, 2), [
    { target: trail[1], movement: first },
    { target: trail[2], movement: second },
  ])
  const cancelled = await execute(
    command,
    {
      ...env,
      signal: controller.signal,
      read: async (file) => {
        if (file === deck) return raw
        setTimeout(() => controller.abort(), 0)
        return JSON.stringify(Array.from({ length: 512 }, () => trail[0]))
      },
    },
    registry,
  )
  assert.ok(!cancelled.ok)
  assert.equal(cancelled.error.code, 'command.cancelled')
})
