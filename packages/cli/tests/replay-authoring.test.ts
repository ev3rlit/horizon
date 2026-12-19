import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import { compileGame, cue, seconds } from '../../../src/engine/composition/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/cli.js'
import { cli, processRun, root } from './process.js'

const file = 'packages/cli/examples/cargo.game.yaml'
const source = readFileSync(root + file, 'utf8')
const plan = compileGame(parse(source))
const cargo = { crates: 3, kg: 2.5 }
const receive = ['--event', 'receive', '--value', JSON.stringify(cargo), '--entity', 'West']
const adjust = ['--event', 'adjust', '--value', '-1.5', '--entity', 'West']
const target = ['--game', file]
const create = ['create', 'replay', ...target, '--at', '500ms', ...receive]
const compose = ['compose', 'replay', ...target, '--stdin', '--at', '0.5', ...adjust]
const first = cue(seconds(0.5), 'receive', cargo, 'West')
const second = cue(seconds(0.5), 'adjust', -1.5, 'West')
const json = JSON.stringify([first, second])
const checked = ['validate', 'replay', '--stdin', ...target]

test('replay creation and composition bind object and scalar inputs at one tick and can be used again', () => {
  const initial = processRun([...create, '--pass-through'])
  assert.equal(initial.status, 0, initial.stderr)
  assert.deepEqual(JSON.parse(initial.stdout), [first])
  const next = processRun([...compose, '--pass-through', '--format', 'yaml'], initial.stdout)
  assert.equal(next.status, 0, next.stderr)
  assert.deepEqual(parse(next.stdout), [first, second])
  const linked = cli(checked, 0, next.stdout)
  assert.deepEqual(linked.value, { valid: true, linked: true, inputs: 2 })
  assert.deepEqual(cli(['validate', 'replay', '--stdin'], 0, next.stdout).value, {
    valid: true,
    inputs: 2,
  })
  assert.deepEqual(
    JSON.parse(processRun([...checked, '--pass-through'], next.stdout).stdout),
    JSON.parse(json),
  )
  const more = cli([...compose], 0, next.stdout)
  assert.deepEqual(more.value, [first, second, second])
  const prepared = unwrap(plan.withInputs({ inputs: [first, second] })).prepare()
  try {
    prepared.advanceTo(2)
    const result = cli(['simulate', 'game', '-f', file, '--at', '2s', '--replay', '-'], 0, next.stdout)
    assert.deepEqual(result.value.state, prepared.inspect())
    assert.equal(result.value.state.values['West.loaded'], 6)
  } finally {
    prepared.dispose()
  }
  assert.equal(
    processRun(['complete', '--', 'create', 'replay', ...target, '--event', 're']).stdout,
    'receive\n',
  )
  assert.equal(
    processRun(['complete', '--', 'compose', 'replay', ...target, '-f', 'xxx', '--event', 'ad']).stdout,
    'adjust\n',
  )
})

test('errors from existing inputs keep the file segment but new flags never blame the accepted prefix', () => {
  const invalid = JSON.stringify([{ ...first, value: { ...cargo, kg: 41 } }])
  const expected = plan.withInputs({ inputs: JSON.parse(invalid) })
  assert.ok(!expected.ok)
  for (const args of [checked, compose]) {
    const result = cli(args, 1, invalid)
    assert.deepEqual(result.error, expected.error)
    const d = result.locations?.[0]
    assert.deepEqual(d?.source, [0, 'value', 'kg'])
    assert.equal(invalid.slice(d.start.offset, d.end.offset), '41')
  }
  const candidate = cli(
    [
      'compose',
      'replay',
      '--stdin',
      ...target,
      '--event',
      'receive',
      '--at',
      '2s',
      '--value',
      '{"crates":2}',
    ],
    1,
    json,
  )
  assert.equal(candidate.error.code, 'input.field')
  assert.deepEqual(candidate.error.path, ['inputs', 2, 'value', 'kg'])
  assert.equal(candidate.locations, undefined)
  const early = cli(['compose', 'replay', '--stdin', ...target, '--at', '1ms', ...adjust], 1, json)
  assert.deepEqual(early.error.path, ['inputs', 2, 'at'])
  assert.equal(early.locations, undefined)
  assert.equal(
    cli(['create', 'replay', ...target, '--at', '1day', ...adjust], 1).error.code,
    'time.invalid',
  )
  assert.equal(
    cli(['create', 'replay', ...target, '--at', '1s', '--event', 'absent'], 1).error.code,
    'input.event',
  )
  assert.equal(
    cli(['validate', 'replay', '--stdin', '--game', '-'], 1, json).error.code,
    'input.conflict',
  )
  assert.equal(
    cli(['validate', 'replay', '--stdin', '--plugins', 'missing'], 1, json).error.code,
    'input.conflict',
  )
  const tooMany = JSON.stringify(Array(4096).fill(second))
  const over = cli(compose, 1, tooMany)
  assert.equal(over.error.code, 'schema.invalid')
  assert.deepEqual(over.error.path, ['inputs'])
})

test('the game may arrive on stdin, while completion reads only the selected game', async () => {
  const row = cli(
    ['create', 'replay', '--game', '-', '--at', '0', '--event', 'adjust', '--entity', 'East'],
    0,
    source,
  )
  assert.deepEqual(row.value, [cue(seconds(0), 'adjust', 1, 'East')])
  const registry = createRegistry()
  let reads = 0
  for (const game of [file, '-']) {
    const words = ['complete', '--', 'compose', 'replay', '--stdin', '--game', game, '--event', 're']
    const result = await execute(
      parseArgv(words, registry, 'complete-input').command,
      {
        project: '.',
        permissions: ['read', 'filesystem'],
        async read(path) {
          reads++
          assert.equal(path, file)
          return source
        },
        async stdin() {
          reads++
          throw Error('Completion must not consume stdin')
        },
      },
      registry,
    )
    assert.ok(result.ok)
    assert.deepEqual(result.value, game === '-' ? [] : ['receive'])
  }
  assert.equal(reads, 1)
  const domain = 'packages/cli/examples/depot.domain.yaml'
  assert.equal(
    cli(['create', 'replay', '--game', domain, '--at', '0', '--event', 'dock'], 0).value[0].event,
    'dock',
  )
  assert.equal(
    cli(['validate', 'replay', '--stdin', '--game', domain], 1, json).error.code,
    'input.event',
  )
  assert.equal(
    processRun(['complete', '--', 'compose', 'replay', '--stdin', ...target, '--entity', 'We']).stdout,
    'West\n',
  )
  assert.equal(
    processRun(['complete', '--', 'create', 'replay', '--game', '-', '--entity', 'We'], source).stdout,
    '\n',
  )
  assert.equal(
    cli(
      [
        'create',
        'replay',
        '--game',
        'works/expedition.scenario.yaml',
        '--event',
        'shelter',
        '--at',
        '0',
      ],
      1,
    ).error.code,
    'input.kind',
  )
})

test('a declarative pipeline forwards each verified replay into the next reader exactly once', async () => {
  const registry = createRegistry()
  const request = (args: string[], id: string) =>
    parseArgv([...args, '--pass-through'], registry, id).command
  const steps = [
    request(create, 'receive'),
    request(compose, 'adjust'),
    request(checked, 'link'),
    parseArgv(['simulate', 'game', '-f', file, '--at', '2s', '--replay', '-'], registry, 'measure')
      .command,
  ]
  const decl = JSON.stringify({ kind: 'everlight.pipeline', version: 1, steps })
  const args = ['run', 'pipeline', '--stdin']
  const fromCLI = cli([...args, '--request-id', 'trip'], 0, decl)
  let reads = 0,
    stdin = 0
  const result = await execute(
    parseArgv(args, registry, 'trip').command,
    {
      project: '.',
      permissions: ['read', 'filesystem', 'execute'],
      async read(path) {
        reads++
        assert.equal(path, file)
        return source
      },
      async stdin() {
        stdin++
        return decl
      },
    },
    registry,
  )
  assert.deepEqual(result, fromCLI)
  assert.equal(fromCLI.value.result.state.values['West.loaded'], 6)
  assert.equal(reads, 4)
  assert.equal(stdin, 1)
})
