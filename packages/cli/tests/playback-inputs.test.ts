import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import test from 'node:test'
import { join } from 'node:path'
import { project } from './sessions.js'
import { below, ref } from '../../../src/engine/composition/index.js'
import { createRegistry, execute, operationSchema } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { parseArgv } from '../src/argv.js'
import { cli, expedition, replay, root, scout } from './process.js'
const load = (path: string) => readFile(root + path, 'utf8')
const game = 'works/expedition.yaml'
const clock = 'works/expedition.clock.yaml'
const story = 'works/orchard.scenario.yaml'
const pins = 'works/orchard.plugins.yaml'
const examples = 'packages/cli/examples/'
const domain = examples + 'beacon.domain.yaml'
const actions = examples + 'beacon.actions.yaml'
const registry = createRegistry()
function request(args: string[], id = 'std') {
  return parseArgv(args, registry, id).command
}
async function via(args: string[], text: string, id = 'std') {
  const body = request(args, id)
  let reads = 0
  const env = localEnvironment(root, {
    stdin: async () => {
      reads++
      return text
    },
  })
  const result = await execute(body, { ...env, project: '.' }, registry)
  assert.ok(result.ok, JSON.stringify(result).slice(0, 600))
  assert.equal(reads, 1)
  return result.value
}

test('a verified replay consumes shared inputs once even with a second game, an absolute clock or a stored command', async (t) => {
  const compare = [
    'verify',
    'replay',
    '-f',
    expedition,
    '--against',
    game,
    '--replay',
    replay,
    '--clock',
    clock,
    '--at',
    '2026-12-19T13:30:00+09:00',
  ]
  const original = cli(compare).value
  for (const key of ['--against', '--replay', '--clock']) {
    const args = [...compare]
    const pos = args.indexOf(key) + 1
    const input = await load(args[pos])
    args[pos] = '-'
    assert.deepEqual(await via(args, input), original)
    assert.deepEqual(cli(args, 0, input).value, original)
  }
  const inputs = await load(replay)
  const { dir, call } = await project(t)
  const stored = parseArgv(
    ['verify', 'replay', '-f', 'game.yaml', '--against', 'game.yaml', '--at', '5.5s', '--replay', '-'],
    registry,
    'stored-input',
    dir,
  ).command
  await writeFile(join(dir, 'check.json'), JSON.stringify(stored))
  assert.deepEqual(call(['--request', 'check.json'], 0, inputs).value, original)
  const attempts = new Map<string, number>()
  const env = {
    ...localEnvironment(root),
    project: '.',
    read: async (file: string) => {
      attempts.set(file, (attempts.get(file) ?? 0) + 1)
      return load(file)
    },
  }
  const repeated = request(compare)
  for (let run = 1; run <= 2; run++) {
    const result = await execute(repeated, env, registry)
    assert.ok(result.ok)
    assert.deepEqual(result.value, original)
    assert.deepEqual([...attempts.values()], [run, run, run, run])
  }
  assert.equal(
    cli([...scout.slice(0, 6), '-', '--at', '5.5s'], 0, inputs).value.status.values.speed,
    3.2,
  )
  const broken = cli(
    ['inspect', 'entity', 'Scout', '-f', game, '--replay', '-'],
    1,
    '[{"at":1,"event":"missing"}]',
  )
  assert.equal(broken.error.code, 'input.event')
  assert.equal(broken.locations[0].file, '-')
  assert.deepEqual(broken.locations[0].source, [0])
})

test('file-backed schedules, queries and package selections accept a pipeline result in their own argument', async () => {
  const selections = [
    [
      ['validate', 'replay', '-f', replay],
      ['inspect', 'entity', 'Scout', '-f', game, '--replay', '-', '--at', '5.5s'],
      '--replay',
      replay,
    ],
    [
      ['validate', 'replay', '-f', replay],
      ['replay', 'game', '-f', game, '--replay', '-', '--at', '5.5s'],
      '--replay',
      replay,
    ],
    [
      ['validate', 'actions', '--domain', domain, '-f', actions],
      ['replay', 'domain', '-f', domain, '--actions', '-'],
      '--actions',
      actions,
    ],
    [
      ['validate', 'packages', '-f', pins],
      ['inspect', 'entity', 'Pear', '-f', story, '--plugins', '-', '--at', '3s'],
      '--plugins',
      pins,
    ],
    [
      ['validate', 'packages', '-f', pins],
      ['preview', 'source', '-f', story, '--plugins', '-', '--at', '3s'],
      '--plugins',
      pins,
    ],
  ] as const
  for (const [source, target, flag, file] of selections) {
    const expected = cli(target.map((x) => (x === '-' ? file : x))).value
    const steps = [request([...source, '--pass-through'], 'prepare'), request([...target], 'use')]
    const pipeline = JSON.stringify({ kind: 'everlight.pipeline', version: 1, steps })
    const response = cli(['run', 'pipeline', '--stdin', '--read-only'], 0, pipeline)
    assert.deepEqual(response.value.result, expected)
    const fields = operationSchema(registry, target[0], target[1]).properties?.arguments
    assert.ok(typeof fields === 'object')
    const option = fields.properties?.[flag.slice(2)]
    assert.ok(typeof option === 'object')
    assert.equal(option['x-everlight-stdin'], true)
  }
})

test('query, catalog, action bindings and replica input streams perform the same work as file operands', async () => {
  const lookup = ['get', 'entities', '-f', game, '--replay', replay, '--at', '5.5s']
  const condition = below(ref('speed'), 4)
  const filtered = cli([...lookup, '--predicate', '-'], 0, JSON.stringify(condition))
  assert.deepEqual(
    cli([...lookup, '--query', '-'], 0, JSON.stringify({ predicate: condition })).value,
    filtered.value,
  )
  const file = examples + 'lift.network.yaml'
  for (const [args, path] of [
    [['query', 'catalog', '-f', 'works/data/romsdalen.query.yaml', '--data'], 'works/data/catalog.json'],
    [['validate', 'actions', '-f', actions, '--domain'], domain],
    [
      [
        'replay',
        'network',
        '-f',
        file,
        '--peer',
        'Ada',
        '--replay',
        examples + 'lift.replay.json',
        '--actions',
      ],
      examples + 'lift.peer.yaml',
    ],
    [['get', 'schema', 'composition', '--plugins'], pins],
    [
      ['verify', 'replay', '-f', story, '--plugins', pins, '--against', story, '--against-plugins'],
      pins,
    ],
  ] as const)
    assert.deepEqual(await via([...args, '-'], await load(path)), cli([...args, path]).value)
})
test('preflight rejects multiple shared inputs without opening even the primary file', async () => {
  let reads = 0
  const env = {
    project: '.',
    permissions: ['read', 'filesystem', 'execute', 'preview'] as const,
    read: async () => {
      reads++
      return ''
    },
    stdin: async () => {
      reads++
      return ''
    },
  }
  for (const command of [
    ['verify', 'replay', '-f', game, '--replay', '-', '--against', '-'],
    ['get', 'entities', '-f', game, '--replay', '-', '--query', '-'],
    ['inspect', 'entity', 'Scout', '--stdin', '--clock', '-'],
    ['preview', 'source', '--plugins', '-', '--data', '-', '-f', story],
  ]) {
    const result = await execute(request(command), env, registry)
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'input.conflict')
  }
  assert.equal(reads, 0)
})
