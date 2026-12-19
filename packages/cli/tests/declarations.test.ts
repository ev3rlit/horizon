import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { parse } from 'yaml'
import { compileGameResult } from '../../../src/engine/composition/index.js'
import { gameFeatures, standardAlgebra, restoreGame, verifyReplay, compileGame } from '../src/core.js'
import { cli, expedition, processRun, replay, root } from './process.js'

const run = ['--file', expedition, '--replay', replay, '--at', '5.5s', '--trace']
const source = readFileSync(root + expedition, 'utf8')
function reference(...args: string[]) {
  const result = processRun(args, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(result.status, 0, result.stderr || result.stdout)
  return JSON.parse(result.stdout)
}

test('validation reports are separate from pipeline declarations and cannot become a game', () => {
  const report = cli(['validate', 'game', '--stdin'], 0, source)
  assert.deepEqual(report.value, { valid: true, kind: 'game', entities: 1, systems: 1 })
  assert.equal(
    cli(['compile', 'game', '--stdin'], 1, JSON.stringify(report)).error.code,
    'schema.invalid',
  )
  const { stdout, status, stderr } = processRun(['validate', 'game', '-f', expedition, '--pass-through'])
  assert.equal(status, 0)
  assert.equal(stderr, '')
  assert.deepEqual(JSON.parse(stdout), parse(source))
  const ir = processRun(['compile', 'game', '--stdin', '--pass-through', '--json'], stdout)
  assert.equal(ir.status, 0, ir.stderr || ir.stdout)
  assert.deepEqual(JSON.parse(ir.stdout), reference(expedition, '--ir'))
  const actual = cli(['replay', 'game', '--stdin', ...run.slice(2)], 0, ir.stdout)
  const { ok, ...expected } = reference(expedition, '--replay=' + replay, '--at=5.5s', '--trace')
  assert.ok(ok)
  assert.deepEqual(actual.value, expected)
  assert.deepEqual(cli(['simulate', 'game', ...run]).value, expected)
  const failed = processRun(['validate', 'game', '--stdin', '--pass-through'], '{"version":1,')
  assert.equal(failed.status, 1)
  assert.match(failed.stderr, /input.syntax/)
  assert.equal(failed.stdout, '')
  assert.equal(cli(['compile', 'game', '--stdin'], 1, failed.stdout).error.code, 'input.empty')
})

test('the game graph and linked system, cause and dependency paths come from the compiler', () => {
  const ir = cli(['compile', 'game', '-f', expedition]).value
  const { graph } = compileGame(ir)
  assert.deepEqual(cli(['explain', 'game', '-f', expedition]).value, graph)
  const system = cli(['explain', 'system', 'Crosswind', '-f', expedition]).value
  assert.deepEqual(
    system.rules,
    graph.rules.filter((rule) => rule.path[0] === 'systems'),
  )
  assert.deepEqual(system.writes, ['Scout.heat'])
  const speed = cli(['explain', 'component', 'Scout.speed', '-f', expedition]).value
  assert.deepEqual(
    speed.dependencies.map((node: { id: string }) => node.id),
    ['Scout.heat', 'Scout.insulation', 'Scout.pace', 'Scout.warmth', 'Scout.speed'],
  )
  assert.deepEqual(
    speed.writers.map((rule: { id: string }) => rule.id),
    ['Scout#shelter', 'Crosswind/Scout#0'],
  )
})

test('scenario IR is self-contained and its clock maps an instant to the same observed state', () => {
  const file = 'works/expedition.scenario.yaml',
    data = 'works/data/catalog.json'
  const args = ['--file', file, '--data', data]
  const { ok, ...expected } = reference(file, '--data=' + data, '--at=5.5s', '--trace')
  assert.ok(ok)
  const ir = cli(['compile', 'scenario', ...args]).value
  assert.deepEqual(ir, reference(file, '--data=' + data, '--ir'))
  assert.deepEqual(
    cli(['replay', 'scenario', '--stdin', '--at', expected.time, '--trace'], 0, JSON.stringify(ir))
      .value,
    expected,
  )
  assert.deepEqual(cli(['simulate', 'scenario', ...args, '--at', '5s500ms', '--trace']).value, expected)
  const invalid = cli(['replay', 'scenario', ...args, '--seed', '0'], 1)
  assert.equal(invalid.error.code, 'option.unknown')
  assert.equal(cli(['validate', 'scenario', '--file', file], 1).error.phase, 'compile')
  const clock = cli([
    'inspect',
    'entity',
    'Scout',
    ...run.slice(0, 4),
    '--at',
    expected.time,
    '--clock',
    'works/expedition.clock.yaml',
  ]).value
  assert.equal(clock.status.time, 5.5)
})

test('checkpoints retain an active effect and replay verification reports the first divergence', () => {
  const snapshot = cli(['create', 'snapshot', ...run.slice(0, 5), '5s']).value
  const sim = restoreGame(snapshot)
  assert.equal(sim.inspect().boosts.length, 1)
  sim.advanceTo(5.5)
  const result = cli(
    ['inspect', 'snapshot', '--stdin', '--at', '5.5s', '--trace'],
    0,
    JSON.stringify(snapshot),
  ).value
  assert.deepEqual(result.state, sim.inspect())
  assert.deepEqual(
    result.outputs.map((o: { name: string }) => o.name),
    ['cold'],
  )
  assert.equal(result.effects[0].kind, 'expire')
  sim.dispose()
  assert.equal(
    cli(['inspect', 'snapshot', '--stdin'], 1, JSON.stringify({ ...snapshot, cursor: 99 })).error.code,
    'snapshot.invalid',
  )
  const replayResult = verifyReplay(snapshot.game, { inputs: snapshot.inputs, through: 5.5 })
  assert.ok(replayResult.ok)
  assert.deepEqual(
    cli(['verify', 'replay', ...run.slice(0, -1), '--against', 'works/expedition.yaml']).value,
    replayResult.value,
  )
  const different = cli(
    ['verify', 'replay', '--stdin', '--against', expedition, ...run.slice(2, -1)],
    1,
    source.replace('pace: 4', 'pace: 6'),
  )
  assert.equal(different.error.code, 'replay.diverged')
  assert.equal(different.error.context.tick, 0)
  assert.deepEqual(different.error.path.slice(0, 2), ['frames', 0])
})

test('compile and runtime failures keep engine paths, causes, partial state and committed outputs', () => {
  const doc = {
    version: 1,
    systems: [],
    entities: [
      {
        kind: 'entity',
        id: 'Miner',
        components: [{ kind: 'component', id: 'ore', initial: 4 }],
        rules: [
          {
            kind: 'when',
            id: 'smelt',
            trigger: { kind: 'at', time: 1 },
            effects: [
              {
                kind: 'sequence',
                effects: [
                  { kind: 'increment', target: { kind: 'ref', component: 'ore' }, value: -1 },
                  { kind: 'emit', name: 'started', value: 1 },
                  { kind: 'fail', code: 'furnace.offline' },
                ],
              },
            ],
          },
        ],
      },
    ],
  }
  const actual = cli(['simulate', 'game', '--stdin', '--at', '1s', '--trace'], 1, JSON.stringify(doc))
  const run = compileGame(doc).prepare()
  const result = run.tryAdvanceTo(1)
  assert.ok(!result.ok)
  assert.equal(result.error.phase, 'runtime')
  assert.equal(result.error.code, 'furnace.offline')
  assert.deepEqual(actual.error, result.error)
  assert.deepEqual(actual.observed.state, run.inspect())
  assert.equal(actual.observed.state.values['Miner.ore'], 3)
  assert.equal(actual.observed.outputs[0].name, 'started')
  run.dispose()
  const invalid = JSON.stringify(doc).replace('"component":"ore"', '"component":"air"')
  const missing = cli(['validate', 'game', '--stdin'], 1, invalid)
  assert.equal(missing.error.phase, 'compile')
  const failed = compileGameResult(JSON.parse(invalid))
  assert.ok(!failed.ok)
  assert.deepEqual(missing.error, failed.error)
  const time = cli(['simulate', 'game', '--file', expedition, '--at', '1ns'], 1)
  assert.equal(time.error.code, 'time.invalid')
  assert.equal(time.error.cause.code, 'duration.invalid')
})

test('feature options, operation catalog and schemas match public APIs', () => {
  assert.deepEqual(cli(['get', 'schema', 'composition']).value, gameFeatures.catalog())
  assert.deepEqual(cli(['get', 'operations']).value, standardAlgebra.catalog())
  assert.deepEqual(cli(['get', 'schema', 'game']).value, reference('--schema=game'))
  assert.ok(cli(['get', 'capabilities']).value.includes('traveller'))
  assert.equal(cli(['describe', 'capability', 'traveller']).value.options.properties.heat.maximum, 100)
  assert.equal(cli(['get', 'schema', 'constructor'], 1).error.code, 'schema.unknown')
})
