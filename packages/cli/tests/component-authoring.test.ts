import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import { z } from 'zod'
import { compileTrack, sampleTrack } from '../../../src/engine/animation/index.js'
import {
  gameSchema,
  above,
  add,
  bounds,
  component,
  compileGame,
  compileGameResult,
  derive,
  entity,
  frequency,
  game,
  gameTime,
  multiply,
  ref,
  set,
  when,
} from '../../../src/engine/composition/index.js'
import { compileMotion, floorAt, verticalBody, withFloor } from '../../../src/engine/domains/index.js'
import { cadence } from '../../../src/engine/signals/index.js'
import { quantity, range } from '../../../src/engine/units/index.js'
import { createRegistry, execute, operationSchema, operation } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { project } from './sessions.js'
import { cli, processRun, root } from './process.js'
const example = 'packages/cli/examples/'
const raw = (file: string) => readFileSync(root + example + file, 'utf8')
const json = (data: unknown) => JSON.stringify(data)
const column = ['create', 'component']
const origin = component('origin', 0)
const started = component('started', 0, bounds(0, 1))
const elapsed = multiply(ref('started'), add(gameTime(), multiply(-1, ref('origin'))))
const track = compileTrack(parse(raw('ripple.track.yaml')))
const radius = derive('radius', sampleTrack(track.ir, elapsed))
const reaction = when(above(ref('Rock', 'grounded'), 0), set('origin', gameTime()), set('started', 1))
const rock = compileMotion(
  withFloor(
    verticalBody('Rock', cadence('physics', frequency(60)), {
      height: quantity('m', 2),
      gravity: quantity('m/s2', 4),
      accepts: range('m/s2', 0, 10),
    }),
    floorAt(quantity('m', 0), range('m', -10, 10), 'land'),
  ),
)

test('compose ordinary and derived columns into a ring driven by actual contact time, then restore mid-animation', async (t) => {
  const { call, dir } = await project(t)
  assert.deepEqual(parse(raw('ripple.elapsed.yaml')), elapsed)
  assert.deepEqual(parse(raw('touchdown.rule.yaml')), reaction)
  const stored = call([...column, 'origin', '--initial', '0']).value
  const flag = call([...column, 'started', '--initial', '0', '--min', '0', '--max', '1']).value
  const formula = processRun([
    'connect',
    'track',
    '-f',
    example + 'ripple.track.yaml',
    '--expression',
    example + 'ripple.elapsed.yaml',
    '--pass-through',
  ])
  assert.equal(formula.status, 0, formula.stderr)
  const size = call([...column, 'radius', '--expression', '-'], 0, formula.stdout).value
  assert.deepEqual([stored, flag, size], [origin, started, radius])
  await writeFile(join(dir, 'parts.json'), json([stored, flag, size, reaction]))
  const empty = call(['create', 'entity', 'Ring']).value
  const assembled = call(
    ['compose', 'entity', 'Ring', '--stdin', '--with', 'parts.json'],
    0,
    json(empty),
  ).value
  const ring = entity('Ring', origin, started, radius, reaction)
  assert.deepEqual(assembled, ring)
  const linked = call(['create', 'game', '--stdin'], 0, json([rock.entity, assembled])).value
  const expected = compileGame(game(rock.entity, ring))
  assert.deepEqual(linked, expected.ir)
  await writeFile(join(dir, 'scene.json'), json(linked))
  const inspect = (at: string) =>
    call(['inspect', 'entity', 'Ring', '-f', 'scene.json', '--at', at]).value.status.values
  assert.deepEqual(inspect('999999us'), { origin: 0, started: 0, radius: 0 })
  assert.deepEqual(inspect('1.25s'), { origin: 1, started: 1, radius: 1 })
  const saved = call(['create', 'snapshot', '-f', 'scene.json', '--at', '1.25s']).value
  for (const [at, radius] of [
    ['1.5s', 2],
    ['2s', 0],
  ] as const) {
    const resumed = call(['inspect', 'entity', 'Ring', '--stdin', '--at', at], 0, json(saved)).value
      .status.values
    assert.deepEqual(resumed, inspect(at))
    assert.deepEqual(resumed, { origin: 1, started: 1, radius })
  }
  const info = call(['explain', 'component', 'Ring.radius', '-f', 'scene.json']).value
  assert.deepEqual(info.writers, expected.graph.rules)
  assert.deepEqual(
    info.writers.map(({ id }: { id: string }) => id),
    ['Rock#integrate', 'Ring#0'],
  )
  assert.ok(info.dependencies.some(({ id }: { id: string }) => id === '$time'))
  assert.deepEqual(call(['export', 'component', 'Ring.radius', '-f', 'scene.json']).value, size)
})
test('source shape errors stay local, unresolved names and numerical bounds are checked by the complete game', () => {
  const failing = cli([...column, 'radius', '--expression', '-'], 1, '{"kind":"ref","component":1}')
  assert.equal(failing.locations[0].file, '-')
  const invalid = [
    cli([...column, 'unknown', '--expression', '-'], 0, json(ref('missing'))).value,
    cli([...column, 'initial', '--initial', '3', '--min', '0', '--max', '2']).value,
  ]
  for (const c of invalid) {
    const input = game(entity('Ring', c))
    const check = compileGameResult(input)
    assert.ok(!check.ok)
    const issue = cli(['create', 'game', '--stdin'], 1, json(input))
    assert.deepEqual(issue.error, check.error)
    assert.deepEqual(issue.locations[0].source, check.error.path)
  }
})
test('local vs qualified identifiers and argument conditions are checked in emitted schemas and preflight before I/O', async () => {
  const registry = createRegistry()
  const readOnly = {
    project: '.',
    permissions: ['read'] as const,
    read: async () => assert.fail('unexpected file access'),
  }
  const cmd = (argv: string[]) => parseArgv(argv, registry, 'member').command
  const create = z.fromJSONSchema(operationSchema(registry, 'create', 'component'))
  const lookup = z.fromJSONSchema(operationSchema(registry, 'export', 'component'))
  const initial = cmd([...column, 'speed', '--initial', '0'])
  const expression = cmd([...column, 'speed', '--expression', 'speed.json'])
  assert.ok(create.safeParse(initial).success && create.safeParse(expression).success)
  assert.ok((await execute(initial, readOnly, registry)).ok)
  const typed = cmd([...column, 'Health', '--type', 'health.yaml'])
  assert.ok(create.safeParse(typed).success)
  const blocked = await execute(typed, readOnly, registry)
  assert.ok(!blocked.ok)
  assert.equal(blocked.error.code, 'permission.denied')
  const denied = await execute(expression, readOnly, registry)
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
  assert.ok(lookup.safeParse(cmd(['export', 'component', 'Runner.speed', '-f', 'x.yaml'])).success)
  assert.ok(!lookup.safeParse(cmd(['export', 'component', 'speed', '-f', 'x.yaml'])).success)
  for (const tail of [
    ['Runner.speed', '--initial', '0'],
    ['speed'],
    ['speed', '--initial', '0', '--min', '0'],
    ['speed', '--initial', '1', '--max', '2'],
    ['speed', '--expression', 'x', '--initial', '1'],
    ['Health', '--type', 'type.json', '--initial', '0'],
    ['Health', '--type', 'type.json', '--expression', 'x'],
    ['Health', '--type', 'type.json', '--min', '0', '--max', '10'],
    ['speed', '--expression', 'x', '--min', '0', '--max', '1'],
  ]) {
    const invalid = cmd([...column, ...tail])
    assert.ok(!create.safeParse(invalid).success, json(invalid))
    const response = await execute(
      invalid,
      { ...readOnly, permissions: ['read', 'filesystem'] },
      registry,
    )
    assert.ok(!response.ok)
  }
  const missing = cli([...column, 'Runner.speed', '--expression', 'missing.yaml', '--emit-command'], 1)
  assert.equal(missing.error.code, 'schema.invalid')
  const usage = processRun(['help', 'create', 'component'])
  assert.equal(usage.status, 0)
  assert.match(usage.stdout, /Local component name/)
  const details = cli(['describe', 'resource', 'component']).value
  assert.ok(details.identifier.pattern.includes('\\.'))
  assert.deepEqual(
    details.operations.find((o: { verb: string }) => o.verb === 'create').identifier.pattern,
    z.toJSONSchema(gameSchema.shape.entities.element.shape.id).pattern,
  )
  assert.throws(
    () =>
      registry.register({
        kind: 'unbound',
        summary: 'Invalid',
        operations: [
          operation({
            verb: 'get',
            effect: 'read',
            permissions: ['read'],
            identifier: z.string(),
            summary: 'No identifier slot',
            args: z.strictObject({}),
            result: z.null(),
            run: () => null,
          }),
        ],
      }),
    /identifier/,
  )
})
