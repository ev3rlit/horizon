import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import {
  batch,
  cues,
  message,
  compileGame,
  seconds,
  eventBatchSchema,
  deliveryReportSchema,
} from '../../../src/engine/composition/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/cli.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const fixture = 'packages/cli/examples/cargo.game.yaml'
const raw = readFileSync(root + fixture, 'utf8')
const game = parse(raw)
const target = ['--game', fixture]
const create = [
  'create',
  'batch',
  '--event',
  'receive',
  '--entity',
  'West',
  '--value',
  '{"crates":3,"kg":2.5}',
]
const cargo = message('receive', { crates: 3, kg: 2.5 }, 'West'),
  tare = message('adjust', -1.5, 'West')
const single = batch(cargo)
const combined = batch(single, batch(tare))
const input = JSON.stringify(combined)

test('batch declarations compose as engine data, preserve order and agree with public distribution schemas', async (t) => {
  const { dir, call } = await project(t)
  assert.deepEqual(cli(create).value, single)
  const singleFile = 'manifest.yaml'
  await writeFile(join(dir, singleFile), stringify(single))
  await writeFile(join(dir, 'cargo.yaml'), raw)
  const args = ['compose', 'batch', '-f', singleFile, '--with', '-', '--game', 'cargo.yaml']
  assert.deepEqual(call(args, 0, stringify(batch(tare))).value, combined)
  assert.deepEqual(call(args, 0, stringify(combined)).value, batch(single, single, tare))
  assert.deepEqual(cli(['validate', 'batch', '--stdin'], 0, input).value, {
    valid: true,
    linked: false,
    items: 2,
  })
  assert.deepEqual(cli(['validate', 'batch', '--stdin', ...target], 0, input).value, {
    valid: true,
    linked: true,
    items: 2,
  })
  for (const [id, schema] of [
    ['batch', eventBatchSchema],
    ['delivery', deliveryReportSchema],
  ] as const) {
    const inspector = processRun(['--schema=' + id], '', ['--import', 'tsx', 'scripts/inspect-game.ts'])
    assert.equal(inspector.status, 0, inspector.stdout)
    const printed = processRun(['get', 'schema', id, '--pass-through'])
    assert.equal(printed.status, 0, printed.stderr)
    assert.deepEqual(JSON.parse(printed.stdout), JSON.parse(inspector.stdout))
    assert.equal(schema.safeParse(id === 'batch' ? combined : { items: [], remaining: 0 }).success, true)
  }
})

test('inline batch creation needs no filesystem and a target requires a host grant before reading', async () => {
  const registry = createRegistry()
  const env = {
    project: '.',
    permissions: ['read'] as const,
    async read(): Promise<string> {
      assert.fail('No filesystem is available')
    },
  }
  const call = (args: string[]) => execute(parseArgv(args, registry, 'prepare').command, env, registry)
  const made = await call(create)
  assert.ok(made.ok)
  assert.deepEqual(made.value, single)
  const refused = await call([...create, ...target])
  assert.ok(!refused.ok)
  assert.equal(refused.error.code, 'permission.denied')
  assert.equal(refused.error.context.permission, 'filesystem')
})

test('scheduling a batch after a replay keeps tied timestamps and can feed a later composition', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'cargo.yaml'), raw)
  await writeFile(join(dir, 'manifest.yaml'), stringify(combined))
  const at = seconds(0.5)
  const previous = cues(at, batch(message('adjust', 2, 'West')))
  const expected = [...previous, ...cues(at, combined)]
  const schedule = [
    'compile',
    'batch',
    '-f',
    'manifest.yaml',
    '--game',
    'cargo.yaml',
    '--at',
    '500ms',
    '--replay',
    '-',
  ]
  const reversed = call(schedule, 1, JSON.stringify(cues(seconds(1), single)))
  assert.deepEqual(reversed.error.path, ['inputs', 1, 'at'])
  assert.equal(reversed.locations, undefined)
  const scheduled = call(schedule, 0, JSON.stringify(previous)).value
  assert.deepEqual(scheduled, unwrap(compileGame(game).withInputs({ inputs: expected })).ir.inputs)
  assert.deepEqual(call(schedule, 0, JSON.stringify(scheduled)).value, [
    ...expected,
    ...cues(at, combined),
  ])
  const pipe = processRun(
    ['compile', 'batch', '--stdin', ...target, '--at', '500ms', '--pass-through'],
    input,
  )
  assert.equal(pipe.status, 0, pipe.stderr)
  assert.deepEqual(JSON.parse(pipe.stdout), cues(at, combined))
  const simulated = cli(
    ['simulate', 'game', '-f', fixture, '--replay', '-', '--at', '2s'],
    0,
    pipe.stdout,
  )
  assert.equal(simulated.value.state.values['West.loaded'], 6)
  assert.equal(
    cli(['compile', 'batch', '--stdin', ...target, '--at', '0', '--replay', '-'], 1, input).error.code,
    'input.conflict',
  )
})

test('a failed bind identifies the actual document on either side of a batch or replay boundary', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'cargo.yaml'), raw)
  await writeFile(join(dir, 'manifest.json'), input)
  const invalid = batch(message('receive', { crates: 3, kg: 44 }, 'West'))
  const text = JSON.stringify(invalid)
  const common = ['-f', 'manifest.json', '--game', 'cargo.yaml']
  const right = call(['compose', 'batch', ...common, '--with', '-'], 1, text)
  const left = call(
    ['compose', 'batch', '--stdin', '--game', 'cargo.yaml', '--with', 'manifest.json'],
    1,
    text,
  )
  const schedule = call(
    ['compile', 'batch', ...common, '--at', '1s', '--replay', '-'],
    1,
    JSON.stringify(cues(seconds(0.5), invalid)),
  )
  for (const [error, index, key] of [
    [right, 2, 'items'],
    [left, 0, 'items'],
    [schedule, 0, 'replay'],
  ] as const) {
    assert.equal(error.error.code, 'input.field')
    assert.deepEqual(error.error.path, ['inputs', index, 'value', 'kg'])
    const pos = error.locations[0]
    assert.equal(pos.file, '-')
    assert.deepEqual(pos.source, key === 'replay' ? [0, 'value', 'kg'] : ['items', 0, 'value', 'kg'])
  }
  assert.equal(cli(['create', 'batch', '--event', 'lost', ...target], 1).error.code, 'input.event')
  const capacity = batch(Array(4096).fill(tare))
  assert.ok(cli(['validate', 'batch', '--stdin', ...target], 0, JSON.stringify(capacity)).value.linked)
  assert.equal(
    call(['compose', 'batch', '-f', 'manifest.json', '--with', '-'], 1, JSON.stringify(capacity)).error
      .code,
    'schema.invalid',
  )
})

test('delivery inspection retains original errors as data and a saved report round-trips', () => {
  const plan = compileGame(parse(readFileSync(root + 'packages/cli/examples/ferry.game.yaml', 'utf8')))
  const run = plan.prepare()
  try {
    const queue = unwrap(run.eventBuffer())
    unwrap(queue.append(batch(message('sell'), message('fallback'), message('sell'))))
    const report = unwrap(queue.drain())
    const args = ['validate', 'delivery', '--stdin']
    assert.deepEqual(cli(args, 0, JSON.stringify(report)).value, {
      valid: true,
      items: 2,
      errors: 1,
      remaining: 1,
      cancelled: false,
    })
    const pipe = processRun([...args, '--pass-through'], stringify(report))
    assert.equal(pipe.status, 0, pipe.stderr)
    assert.deepEqual(JSON.parse(pipe.stdout), report)
    const wrong = cli(args, 1, JSON.stringify({ ...report, remaining: -1 }))
    assert.deepEqual(wrong.locations[0].source, ['remaining'])
  } finally {
    run.dispose()
  }
})
