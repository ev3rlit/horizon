import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { compileGame, replayFrames, verifyReplay } from '../../../src/engine/composition/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, expedition, replay, root } from './process.js'

const game = 'packages/cli/examples/ferry.game.yaml'
const tickets = 'packages/cli/examples/ferry.replay.json'
const load = (file: string) => readFileSync(root + file, 'utf8')
const source = parse(load(game))
const spec = { inputs: JSON.parse(load(tickets)), through: 1, seed: 0, samples: [] }
const record = ['create', 'recording', '-f', game, '--replay', tickets]
const play = ['replay', 'recording', '--game', game, '--stdin']
const serialized = JSON.stringify(spec)
const registry = createRegistry()
function request(args: string[], id = 'trip') {
  return parseArgv(args, registry, id).command
}
const env = { ...localEnvironment(root), project: '.' }

test('a portable recording preserves both visits to an interrupted tick and can be paged by frame index', async () => {
  const direct = unwrap(compileGame(source).replay(spec))
  const expected = [...replayFrames(source, spec)]
  assert.deepEqual([...direct], expected)
  assert.deepEqual(cli(record).value, direct.ir)
  const full = cli(play, 0, serialized).value
  assert.deepEqual(full, { offset: 0, next: null, frames: expected })
  assert.deepEqual(
    expected.map((f) => [f.tick, f.state.values['Counter.stock'], f.error?.code]),
    [
      [0, 5, undefined],
      [1000000, 4, 'route.none'],
      [1000000, 3, undefined],
    ],
  )
  const partial = [...play, '--limit', '1']
  for (const offset of [0, 1, 2, 3, 9]) {
    const page = cli([...partial, '--offset', String(offset)], 0, serialized).value
    assert.deepEqual(page, {
      offset,
      next: offset < 2 ? offset + 1 : null,
      frames: expected.slice(offset, offset + 1),
    })
  }
  const calls = await Promise.all(
    [0, 1, 2].map((i) =>
      execute(
        request([...partial, '--offset', String(i)]),
        { ...env, stdin: async () => serialized },
        registry,
      ),
    ),
  )
  assert.deepEqual(
    calls.map((r) => r.ok && r.value),
    expected.map((frame, i) => ({ offset: i, next: i === 2 ? null : i + 1, frames: [frame] })),
  )
  assert.deepEqual(
    cli(['verify', 'recording', '--stdin', '--game', game], 0, serialized).value,
    unwrap(verifyReplay(source, spec)),
  )
})

test('the time grid, local clock and input seed agree with the public replay plan, inspector schema and a second source', () => {
  const command = [
    'create',
    'recording',
    '-f',
    expedition,
    '--replay',
    replay,
    '--clock',
    'works/expedition.clock.yaml',
    '--seed',
    '12',
    '--at',
    '2026-12-19T13:30:00+09:00',
    '--step',
    '500ms',
    '--samples',
    '["5.25s","2026-12-19T10:30:00+09:00","0.25s","5.25s"]',
  ]
  const result = processRun([...command, '--pass-through'])
  assert.equal(result.status, 0, result.stderr)
  const ir = JSON.parse(result.stdout)
  assert.deepEqual(ir, {
    inputs: JSON.parse(load(replay)),
    seed: 12,
    through: 5.5,
    step: 0.5,
    samples: [5.25, 2.5, 0.25, 5.25],
  })
  const reference = processRun(['--schema=recording'], '', [
    '--import',
    'tsx',
    'scripts/inspect-game.ts',
  ])
  assert.equal(reference.status, 0)
  assert.deepEqual(cli(['get', 'schema', 'recording']).value, JSON.parse(reference.stdout))
  const original = parse(load('works/expedition.yaml'))
  const frames = [...replayFrames(original, ir)]
  const data = cli(['replay', 'recordings', '--stdin', '--game', expedition], 0, result.stdout).value
  assert.deepEqual(data.frames, frames)
  assert.equal(frames.at(-1)?.state.values['Scout.speed'], 3.2)
  assert.equal(frames.filter((f) => f.tick === 5250000).length, 1)
  const verify = [
    'verify',
    'recording',
    '--stdin',
    '--game',
    expedition,
    '--against',
    'works/expedition.yaml',
  ]
  assert.deepEqual(cli(verify, 0, result.stdout).value, unwrap(verifyReplay(original, ir)))
  const diverged = cli(
    ['verify', 'recording', '--stdin', '--game', expedition, '--against', game],
    1,
    '{"through":0}',
  ).error
  assert.equal(diverged.code, 'replay.diverged')
  assert.deepEqual(diverged.path.slice(0, 3), ['frames', 0, 'state'])
  assert.equal(diverged.context.tick, 0)
})

test('unlinked validation, invalid event positions, time arguments and overlapping inputs remain distinct', async () => {
  const check = ['validate', 'recording', '--stdin']
  const missing = 'through: 2\ninputs:\n  - { at: 1, event: nowhere }\n'
  assert.deepEqual(cli(check, 0, missing).value, { valid: true, linked: false, through: 2, inputs: 1 })
  assert.deepEqual(cli([...check, '--game', game], 0, serialized).value, {
    valid: true,
    linked: true,
    through: 1,
    inputs: 4,
  })
  for (const args of [[...check, '--game', game], play]) {
    const result = cli(args, 1, missing)
    assert.equal(result.error.code, 'input.event')
    assert.deepEqual(result.error.path, ['inputs', 0])
    assert.deepEqual(result.locations[0].source, ['inputs', 0])
    assert.equal(result.locations[0].file, '-')
  }
  const invalid = cli(check, 1, '{"through":1,"step":0}')
  assert.equal(invalid.error.code, 'schema.invalid')
  assert.deepEqual(invalid.error.path, ['step'])
  assert.deepEqual(cli([...record, '--samples', '["1s","3miles"]'], 1).error.path, [
    'arguments',
    'samples',
    1,
  ])
  assert.equal(cli([...check, '--plugins', 'missing'], 1, '{"through":0}').error.code, 'input.conflict')
  assert.equal(cli([...record, '--step', '0s'], 1).error.code, 'schema.invalid')
  const stdin = processRun([...check, '--pass-through'], '{"through":0}')
  assert.equal(stdin.status, 0, stdin.stderr)
  assert.deepEqual(JSON.parse(stdin.stdout), { through: 0, seed: 0, inputs: [], samples: [] })
  let reads = 0
  for (const args of [
    [...check, '--game', '-'],
    ['verify', 'recording', '--game', '-', '-f', 'absent', '--against', '-'],
    ['replay', 'game', '--stdin', '--replay', '-'],
  ]) {
    const res = await execute(
      request(args),
      {
        ...env,
        stdin: async () => {
          reads++
          return ''
        },
        read: async () => {
          reads++
          return ''
        },
      },
      registry,
    )
    assert.ok(!res.ok)
    assert.equal(res.error.code, 'input.conflict')
  }
  assert.equal(reads, 0)
})

test('scenario input times travel with the recording and a pipeline carries only the linked schedule', () => {
  const story = ['-f', 'works/orchard.scenario.yaml', '--plugins', 'works/orchard.plugins.yaml']
  const data = cli(['compile', 'scenario', ...story]).value
  const schedule = cli(['create', 'recording', ...story, '--at', '3s']).value
  assert.deepEqual(schedule, { inputs: data.inputs, seed: data.seed, through: 3, samples: [] })
  const extracted = cli(['compile', 'scenario', ...story, '--emit', 'game']).value
  assert.deepEqual(extracted, data.game)
  const frames = [...replayFrames(extracted, schedule)]
  assert.equal(frames.at(-1)?.state.values['Pear.fruit'], 6)
  const steps = [
    request([...record, '--pass-through'], 'create'),
    request(['validate', 'recording', '--game', game, '--stdin', '--pass-through'], 'check'),
    request(play),
  ]
  const file = JSON.stringify({ kind: 'everlight.pipeline', version: 1, steps })
  assert.deepEqual(cli(['run', 'pipeline', '--stdin', '--read-only'], 0, file).value.result.frames, [
    ...replayFrames(source, spec),
  ])
})

test('the page limit stops long runs and rejects invalid pages, scenario targets and competing stdin before execution', async () => {
  const long = '{"through":1,"step":0.000001}'
  const page = cli(play, 0, long).value
  assert.equal(page.frames.length, 32)
  assert.equal(page.next, 32)
  assert.equal(page.frames.at(-1).tick, 31)
  assert.equal(cli([...play, '--limit', '129'], 1, long).error.code, 'schema.invalid')
  const duplicated = cli(
    ['replay', 'game', '--stdin', '--replay', '-', '--timeout', '100'],
    1,
    load(game),
  )
  assert.equal(duplicated.error.code, 'input.conflict')
  const scenario = cli(
    ['replay', 'recording', '--stdin', '--game', 'works/orchard.scenario.yaml'],
    1,
    serialized,
  )
  assert.equal(scenario.error.code, 'input.kind')
  const registryRequest = request(['verify', 'recording', '--stdin', '--game', game, '--against', game])
  let reads = 0
  const compared = await execute(
    registryRequest,
    {
      ...env,
      read: async (file) => {
        reads++
        return load(file)
      },
      stdin: async () => serialized,
    },
    registry,
  )
  assert.ok(compared.ok)
  assert.equal(reads, 1)
  const denied = await execute(
    registryRequest,
    {
      ...env,
      permissions: ['read', 'filesystem'],
      read: async () => assert.fail(),
      stdin: async () => assert.fail(),
    },
    registry,
  )
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
})
