import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { batch, compileGame, message, targeted } from '../../../src/engine/composition/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'
import { project } from './sessions.js'

const game = 'packages/cli/examples/cargo.game.yaml'
const raw = readFileSync(root + game, 'utf8')
const load = message('receive', { crates: 3, kg: 2.5 }, 'West'),
  tare = message('adjust', -1.5, 'West')
const manifest = batch(load, tare)
const create = [
  'create',
  'message',
  '--event',
  load.event,
  '--entity',
  'West',
  '--value',
  JSON.stringify(load.value),
]
const against = ['--game', game]
const validate = ['validate', 'message', '--stdin']

test('one message can be written, bound, exported and fed back into a batch with its scalar default intact', async (t) => {
  const { dir, call, flags } = await project(t)
  await writeFile(join(dir, 'cargo.yaml'), raw)
  await writeFile(join(dir, 'cargo.batch.yaml'), stringify(manifest))
  assert.deepEqual(cli(create).value, load)
  assert.deepEqual(cli([...create, ...against]).value, load)
  assert.deepEqual(cli(['create', 'message', '--event', 'adjust']).value, message('adjust'))
  assert.deepEqual(cli(validate, 0, JSON.stringify(load)).value, {
    valid: true,
    linked: false,
    event: 'receive',
  })
  assert.deepEqual(cli([...validate, ...against], 0, stringify(load)).value, {
    valid: true,
    linked: true,
    event: 'receive',
  })
  const bare = { event: 'adjust' }
  const echoed = processRun([...validate, ...against, '--pass-through'], JSON.stringify(bare))
  assert.equal(echoed.status, 0, echoed.stderr)
  assert.deepEqual(JSON.parse(echoed.stdout), bare)
  const extracted = processRun([
    'export',
    'message',
    '0',
    '-f',
    'cargo.batch.yaml',
    '--pass-through',
    ...flags,
  ])
  assert.equal(extracted.status, 0, extracted.stderr)
  assert.deepEqual(JSON.parse(extracted.stdout), load)
  assert.deepEqual(call(['export', 'message', '1', '-f', 'cargo.batch.yaml']).value, tare)
  assert.equal(
    call(['export', 'message', '2', '-f', 'cargo.batch.yaml'], 1).error.code,
    'message.missing',
  )
  assert.deepEqual(
    call(['create', 'batch', '--stdin', '--game', 'cargo.yaml'], 0, extracted.stdout).value,
    batch(load),
  )
  assert.equal(
    processRun(['complete', ...flags, '--', 'export', 'message', '-f', 'cargo.batch.yaml', '']).stdout,
    '0\n1\n',
  )
  assert.equal(
    processRun(['complete', '--', 'create', 'message', ...against, '--event', 'rec']).stdout,
    'receive\n',
  )
  assert.equal(
    processRun(['complete', '--', 'create', 'message', ...against, '--entity', 'W']).stdout,
    'West\n',
  )
})

test('mixed operands preserve the algebra of batch, including empty groups, unmodified order and precise original field locations', async (t) => {
  const { dir, call } = await project(t)
  await writeFile(join(dir, 'cargo.yaml'), raw)
  await writeFile(join(dir, 'west.json'), JSON.stringify(load))
  await writeFile(join(dir, 'group.json'), JSON.stringify(manifest))
  const target = ['--game', 'cargo.yaml']
  const form = ['create', 'batch', '--stdin', ...target]
  for (const part of [load, [load, tare], manifest, [], [{ event: 'adjust' }]])
    assert.deepEqual(call(form, 0, JSON.stringify(part)).value, batch(part))
  const merge = ['compose', 'batch', ...target]
  const concatenate = [...merge, '-f', 'west.json', '--with', '-']
  assert.deepEqual(call(concatenate, 0, JSON.stringify(tare)).value, manifest)
  assert.deepEqual(call(concatenate, 0, stringify([tare, load])).value, batch(manifest, load))
  assert.deepEqual(
    call([...merge, '--stdin', '--with', 'group.json'], 0, stringify([load, tare])).value,
    batch(manifest, manifest),
  )
  const bad = message('receive', { crates: 3, kg: 44 }, 'West')
  for (const [args, part, expected, index] of [
    [[...validate, ...target], bad, ['value', 'kg'], 0],
    [form, [tare, bad], [1, 'value', 'kg'], 1],
    [concatenate, bad, ['value', 'kg'], 1],
    [[...merge, '--stdin', '--with', 'west.json'], [load, bad], [1, 'value', 'kg'], 1],
    [concatenate, batch(tare, bad), ['items', 1, 'value', 'kg'], 2],
  ] as const) {
    const text = JSON.stringify(part)
    const problem = call([...args], 1, text)
    assert.equal(problem.error.code, 'input.field')
    assert.deepEqual(problem.error.path, ['inputs', index, 'value', 'kg'])
    assert.deepEqual(problem.locations[0].source, expected)
    const range = problem.locations[0]
    assert.equal(range.file, '-')
    assert.equal(text.slice(range.start.offset, range.end.offset), '44')
  }
})

test('message and batch authoring check permissions before I/O, reject ambiguous sources and do not dispatch', async () => {
  const gameDoc = parse(raw)
  const rule = gameDoc.systems[0].rules[0]
  rule.trigger = targeted(rule.trigger)
  const plan = compileGame(gameDoc)
  const registry = createRegistry()
  let reads = 0
  const call = (argv: string[], allowed = false) =>
    execute(
      parseArgv(argv, registry, 'message').command,
      {
        project: '.',
        permissions: allowed ? ['read', 'filesystem'] : ['read'],
        async read() {
          reads++
          return JSON.stringify(gameDoc)
        },
        async stdin() {
          reads++
          return JSON.stringify(load)
        },
      },
      registry,
    )
  for (const args of [create, ['create', 'batch', '--event', 'adjust']]) assert.ok((await call(args)).ok)
  for (const args of [
    [...create, ...against],
    ['create', 'batch', '--stdin'],
    ['create', 'batch', '-f', 'cargo.json'],
  ]) {
    const result = await call(args)
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'permission.denied')
  }
  assert.equal(reads, 0)
  for (const extra of [
    ['--event', 'adjust'],
    ['--entity', 'West'],
    ['--value', '2'],
    ['-f', 'extra.json'],
  ]) {
    const result = await call(['create', 'batch', '--stdin', ...extra], true)
    assert.ok(!result.ok)
    assert.equal(result.error.code, 'input.conflict')
  }
  assert.equal(reads, 0)
  const missing = await call(['create', 'message', '--event', 'receive', ...against], true)
  const bound = plan.withInputs({ inputs: [{ at: 0, event: 'receive', value: 1 }] })
  assert.ok(!missing.ok && !bound.ok)
  assert.equal(missing.error.code, bound.error.code)
  assert.equal(missing.error.code, 'input.targetRequired')
  const accepted = await call([...create, ...against], true)
  assert.ok(accepted.ok)
  assert.deepEqual(accepted.value, load)
  assert.equal(reads, 2)
})
