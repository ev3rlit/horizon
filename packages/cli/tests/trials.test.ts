import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse } from 'yaml'
import { compileGame, ref } from '../../../src/engine/composition/index.js'
import { compileTrials, trial, trials, seeds } from '../../../src/engine/trials/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { localEnvironment } from '../src/node.js'
import { project } from './sessions.js'
import { cli, processRun, root } from './process.js'

const ferry = 'packages/cli/examples/ferry.game.yaml'
const load = (f: string) => readFileSync(root + f, 'utf8')
const game = compileGame(parse(load(ferry))).ir
const morning = { through: 1, inputs: JSON.parse(load('packages/cli/examples/ferry.replay.json')) }
const morningText = JSON.stringify(morning)
const stock = ref('Counter', 'stock')
const day = trials(game, stock, seeds('morning', morning, 7, 3))
const afternoon = { through: 0, seed: 15 }
const all = trials(day, trial('afternoon', afternoon))
const create = [
  'create',
  'trials',
  'morning',
  '--game',
  ferry,
  '--signals',
  '["Counter.stock"]',
  '--seeds',
  '[7,3]',
  '--stdin',
]
const registry = createRegistry()
const request = (args: string[], id = 'trips') => parseArgv(args, registry, id).command
const env = { ...localEnvironment(root), project: '.' }
function reference(args: string[], code = 0) {
  const outcome = processRun(args, '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
  assert.equal(outcome.status, code, outcome.stderr || outcome.stdout)
  return JSON.parse(outcome.stdout)
}
test('trial declarations and installed schemas match the core compiler, inspector, and a second composition', async (t) => {
  const { dir, call } = await project(t)
  const raw = processRun([...create, '--pass-through'], morningText)
  assert.equal(raw.status, 0, raw.stderr)
  assert.deepEqual(JSON.parse(raw.stdout), day)
  const file = join(dir, 'day.json')
  await writeFile(file, raw.stdout)
  const appended = call(
    ['compose', 'trials', 'afternoon', '-f', 'day.json', '--with', '-'],
    0,
    JSON.stringify(afternoon),
  )
  assert.deepEqual(appended.value, all)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), day)
  const path = join(dir, 'all.json')
  await writeFile(path, JSON.stringify(all))
  assert.deepEqual(call(['validate', 'trials', '-f', 'all.json']).value, {
    valid: true,
    runs: 3,
    signals: 1,
  })
  assert.deepEqual(call(['compile', 'trials', '-f', 'all.json']).value, reference([path, '--ir']))
  for (const [name, core] of [
    ['trials', 'trials'],
    ['trial-report', 'trialReport'],
  ])
    assert.deepEqual(cli(['get', 'schema', name]).value, reference(['--schema=' + core]))
  const runs = unwrap(compileTrials(all).run())
  assert.deepEqual(reference([path]), { ok: true, kind: 'trials', runs })
  const result = call(['run', 'trials', '-f', 'all.json'])
  assert.deepEqual(result.value, runs)
  assert.deepEqual(
    runs.map((r) => r.id),
    ['morning-7', 'morning-3', 'afternoon'],
  )
  const first = unwrap(runs[0].result)
  assert.deepEqual(first.ticks, [0, 1000000, 1000000])
  assert.deepEqual(first.cursors, [0, 3, 4])
  assert.deepEqual(first.values['Counter.stock'], [5, 4, 3])
  assert.deepEqual(
    first.events.filter((e) => e.kind === 'error').map((e) => e.handling),
    ['handled', 'handled', 'unhandled'],
  )
  assert.ok(first.complete)
  const saved = processRun(['run', 'trials', '--stdin', '--pass-through'], JSON.stringify(all))
  assert.equal(saved.status, 0)
  assert.deepEqual(cli(['validate', 'trial-report', '--stdin'], 0, saved.stdout).value, {
    valid: true,
    runs: 3,
  })
  assert.deepEqual(cli(['inspect', 'trial', 'morning-7', '--stdin'], 0, saved.stdout).value, runs[0])
})

test('a failed capture returns the remaining successful rows in declaration order and preserves the core path', async (t) => {
  const { dir, call } = await project(t)
  const manifest = trials(
    game,
    stock,
    trial('dense', { through: 0.1, step: 0.000001 }),
    trial('quiet', afternoon),
  )
  const path = join(dir, 'sailing.json')
  await writeFile(path, JSON.stringify(manifest))
  const inspector = reference([path], 1)
  assert.equal(inspector.ok, false)
  const failed = call(['run', 'trials', '-f', 'sailing.json'], 1)
  assert.deepEqual(failed.error, inspector.error)
  assert.equal(failed.error.code, 'trial.captureLimit')
  assert.deepEqual(failed.error.path, ['runs', 0])
  assert.deepEqual(failed.observed.runs, inspector.runs)
  assert.deepEqual(failed.locations[0].source, ['runs', 0])
  assert.deepEqual(failed.observed.runs[1].result.value.values['Counter.stock'], [5])
  assert.deepEqual(
    cli(['inspect', 'trial', 'quiet', '--stdin'], 0, JSON.stringify(failed.observed.runs)).value,
    inspector.runs[1],
  )
})

test('named input, duplicates, over-budget groups and missing signals fail before producing any run', async (t) => {
  const { dir, call } = await project(t)
  const spec = { through: 1, inputs: [{ at: 0, event: 'wrong' }] }
  await writeFile(join(dir, 'base.json'), JSON.stringify(day))
  await writeFile(join(dir, 'bad.json'), JSON.stringify(spec))
  const bad = call(['compose', 'trials', 'late', '-f', 'base.json', '--with', 'bad.json'], 1)
  assert.equal(bad.error.code, 'input.event')
  assert.deepEqual(bad.error.path, ['runs', 2, 'recording', 'inputs', 0])
  assert.equal(bad.locations[0].file, 'bad.json')
  assert.deepEqual(bad.locations[0].source, ['inputs', 0])
  assert.equal(
    cli(
      create.map((a) => (a === '[7,3]' ? '[7,7]' : a)),
      1,
      morningText,
    ).error.code,
    'trial.duplicate',
  )
  const signal = cli(
    create.map((a) => (a === '["Counter.stock"]' ? '["Counter.void"]' : a)),
    1,
    morningText,
  )
  assert.equal(signal.error.code, 'trial.signal')
  assert.equal(signal.locations, undefined)
  const before = { ...day, signals: [ref('Ghost', 'stock')] }
  await writeFile(join(dir, 'broken.json'), JSON.stringify(before))
  const invalidBase = call(
    ['compose', 'trials', 'late', '-f', 'broken.json', '--with', '-'],
    1,
    morningText,
  )
  assert.equal(invalidBase.locations[0].file, 'broken.json')
  assert.deepEqual(invalidBase.locations[0].source, ['signals', 0])
  const huge = JSON.stringify({ through: 1, samples: Array.from({ length: 4096 }, (_, i) => i / 4096) })
  const many = JSON.stringify(Array.from({ length: 2048 }, (_, i) => i))
  const oversized = await execute(
    request(create.map((x) => (x === '[7,3]' ? many : x))),
    { ...env, stdin: async () => huge },
    registry,
  )
  assert.ok(!oversized.ok)
  assert.equal(oversized.error.code, 'declaration.limit')
  const denied = await execute(
    request(['run', 'trials', '--stdin']),
    { ...env, permissions: ['read', 'filesystem'], stdin: async () => assert.fail('started') },
    registry,
  )
  assert.ok(!denied.ok)
  assert.equal(denied.error.code, 'permission.denied')
})

test('saved rows have one unambiguous identity, expose completions and remain data even on failure', async (t) => {
  const { dir, flags } = await project(t)
  const runs = unwrap(compileTrials(day).run())
  await writeFile(join(dir, 'report.json'), JSON.stringify(runs))
  const completion = processRun([
    'complete',
    ...flags,
    '--',
    'inspect',
    'trial',
    '-f',
    'report.json',
    'morning-',
  ])
  assert.equal(completion.status, 0, completion.stderr)
  assert.deepEqual(completion.stdout.trim().split('\n').sort(), ['morning-3', 'morning-7'])
  const select = ['inspect', 'trial', 'morning-7', '--stdin']
  assert.equal(cli(select, 1, JSON.stringify([runs[0], runs[0]])).error.code, 'trial.duplicate')
  assert.equal(cli(select, 1, JSON.stringify([runs[1]])).error.code, 'trial.missing')
  const malformed = cli(
    ['validate', 'trial-report', '--stdin'],
    1,
    '[{"id":"morning-7","result":{"ok":true,"value":null}}]',
  )
  assert.equal(malformed.error.code, 'schema.invalid')
  assert.equal(malformed.locations[0].file, '-')
})

test('recording, trials and report form a reusable pipeline, with the same SDK and process results', async () => {
  const steps = [
    request(
      [
        'create',
        'recording',
        '-f',
        ferry,
        '--replay',
        'packages/cli/examples/ferry.replay.json',
        '--pass-through',
      ],
      'record',
    ),
    request([...create, '--pass-through'], 'group'),
    request(['run', 'trials', '--stdin', '--pass-through'], 'collect'),
    request(['inspect', 'trial', 'morning-3', '--stdin'], 'select'),
  ]
  const source = JSON.stringify({ kind: 'everlight.pipeline', version: 1, steps })
  const select = ['run', 'pipeline', '--stdin', '--read-only']
  const cliValue = cli(select, 0, source).value
  const direct = await execute(request(select), { ...env, stdin: async () => source }, registry)
  assert.ok(direct.ok)
  assert.deepEqual(direct.value, cliValue)
  assert.deepEqual(cliValue.result, unwrap(compileTrials(day).run())[1])
})
