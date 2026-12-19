import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { copyFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import { z } from 'zod'
import {
  compileGame,
  eventValueSchema,
  fieldSchema,
  type EventValue,
} from '../../../src/engine/composition/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun, root } from './process.js'
import { pin, project } from './sessions.js'

const name = 'packages/cli/examples/cargo.game.yaml'
const raw = readFileSync(root + name, 'utf8')
const cargo = parse(raw)
const plan = compileGame(cargo)
const load = { crates: 3, kg: 2.5 }
const json = JSON.stringify(load)
const select = ['-f', name]

test('event discovery follows compiled entity and system handlers without running or reading twice', async () => {
  const args = ['get', 'events', ...select]
  const response = cli([...args, '--request-id', 'list'])
  const all = response.value
  assert.deepEqual(
    all.map((e: { id: string }) => e.id),
    ['receive', 'adjust'],
  )
  assert.deepEqual(all[0].fields, plan.fieldsFor('receive'))
  assert.deepEqual(
    all[0].handlers,
    plan.graph.rules
      .filter((r) => r.trigger.kind === 'event' && r.trigger.name === 'receive')
      .map((r) => ({ rule: r.id, entity: r.entity, label: '화물 접수', path: r.path })),
  )
  assert.equal(all[1].fields, undefined)
  const registry = createRegistry()
  let reads = 0
  const direct = await execute(
    parseArgv(args, registry, 'list').command,
    {
      project: '.',
      permissions: ['read', 'filesystem'],
      async read(path) {
        assert.equal(path, name)
        reads++
        return raw
      },
    },
    registry,
  )
  assert.equal(reads, 1)
  assert.deepEqual(direct, response)
  assert.equal(cli([...args, '--entity', 'Lost'], 1).error.code, 'entity.missing')
  assert.equal(cli(['describe', 'event', 'lost', ...select], 1).error.code, 'event.missing')
  const completion = processRun(['complete', '--', 'describe', 'event', ...select, 're'])
  assert.equal(completion.stdout, 'receive\n')
  for (const [id, schema] of [
    ['event-field', fieldSchema],
    ['event-value', eventValueSchema],
  ] as const) {
    const result = processRun(['get', 'schema', id, '--pass-through'])
    assert.deepEqual(JSON.parse(result.stdout), z.toJSONSchema(schema, { io: 'input' }))
  }
})

test('schema for one event agrees with game binding on bounds, required keys and extra properties', () => {
  for (const id of ['receive', 'adjust']) {
    const args = ['describe', 'event', id, ...select, '--entity', 'West']
    const report = cli(args).value
    assert.equal(report.handlers.length, 1)
    assert.equal(report.handlers[0].entity, 'West')
    assert.equal(report.valueRequired, id === 'receive')
    const result = processRun([...args, '--emit', 'schema', '--pass-through'])
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(JSON.parse(result.stdout), report.valueSchema)
    const validator = z.fromJSONSchema(report.valueSchema)
    for (const value of [
      1,
      0,
      -1,
      { crates: 1, kg: 0.25 },
      { crates: 24, kg: 40 },
      load,
      ...[0, 25, 1.5].map((crates) => ({ ...load, crates })),
      { kg: 1 },
      { ...load, kg: 0 },
      { ...load, kg: 41 },
      { ...load, extra: 0 },
    ]) {
      const expected = plan.withInputs({ inputs: [{ at: 0, event: id, value, entity: 'West' }] })
      assert.equal(validator.safeParse(value).success, expected.ok, JSON.stringify({ id, value }))
    }
  }
})

test('targeted values are preserved in a suspended session and versioned publication agrees with a direct run', async (t) => {
  const { dir, call, session, content, flags } = await project(t)
  await copyFile(root + name, join(dir, 'freight.yaml'))
  const first = call(['create', 'session', 'summit', '-f', 'freight.yaml']).value
  const description = call(['describe', 'event', 'receive', ...session]).value
  assert.deepEqual(description, cli(['describe', 'event', 'receive', ...select]).value)
  assert.equal(
    call(['get', 'events', ...session, '-f', 'freight.yaml'], 1).error.code,
    'context.session',
  )
  const suggestions = processRun(['complete', ...flags, '--', 'send', 'event', ...session, 'rec'])
  assert.equal(suggestions.stdout, 'receive\n')
  const before = await content()
  const send = ['send', 'event', 'receive', ...session, '--entity', 'West', ...pin(first.revision)]
  const run = plan.prepare()
  try {
    const invalid: (EventValue | undefined)[] = [
      undefined,
      { crates: 2 },
      { crates: 0, kg: 1 },
      { ...load, price: 7 },
    ]
    for (const value of invalid) {
      const direct = run.trySend('receive', value, 'West')
      assert.ok(!direct.ok)
      const result = call(
        [...send, ...(value === undefined ? [] : ['--value', JSON.stringify(value)])],
        1,
      )
      assert.deepEqual(result.error, direct.error)
      assert.equal(result.observed.applied, false)
      assert.equal(await content(), before)
    }
    assert.ok(run.trySend('receive', load, 'West').ok)
    const preview = call([...send, '--value', json, '--dry-run', '--read-only']).value
    assert.deepEqual(preview.state, run.inspect())
    assert.equal(preview.state.waiting, 1)
    assert.equal(await content(), before)
    const submitted = call([...send, '--value', json]).value
    assert.deepEqual(submitted, { ...preview, applied: true })
    assert.deepEqual(call(['export', 'snapshot', ...session]).value, run.snapshot())
    const stepped = call(['step', 'session', 'summit', '--at', '1s', ...pin(submitted.revision)]).value
    run.advanceTo(1)
    assert.deepEqual(stepped.state, run.inspect())
    assert.equal(stepped.state.values['West.loaded'], 7.5)
    assert.equal(stepped.state.values['East.loaded'], 0)
    const watched = call(['watch', 'events', ...session, '--filter', 'output.weighed']).value
    assert.deepEqual(
      watched.events.map((e: { data: { value: number } }) => e.data.value),
      [7.5],
    )
    assert.equal(call([...send, '--value', json], 1).error.code, 'revision.conflict')
  } finally {
    run.dispose()
  }
})

test('streaming cells accept the same object and point to the exact rejected field in the action source', async (t) => {
  const { dir, call } = await project(t)
  const coast = parse(readFileSync(root + 'packages/cli/examples/coast.streaming.yaml', 'utf8'))
  coast.chunks[1].source = cargo
  await writeFile(join(dir, 'coast.json'), JSON.stringify(coast))
  const script = (value: object) =>
    JSON.stringify([
      { kind: 'focus', x: 1, z: 0 },
      { kind: 'send', chunk: 'east', event: 'receive', value, entity: 'East' },
      { kind: 'step', chunk: 'east', at: '1s' },
      { kind: 'read', chunk: 'east', entity: 'East', component: 'loaded' },
    ])
  const args = ['replay', 'streaming', '-f', 'coast.json', '--actions', '-']
  const good = call(args, 0, script(load))
  assert.equal(good.value.steps.at(-1).value, 7.5)
  const bad = script({ ...load, kg: 41 })
  const failed = call(args, 1, bad)
  assert.equal(failed.error.code, 'input.field')
  assert.deepEqual(failed.error.path, ['value', 'kg'])
  assert.equal(failed.observed.failedStep, 1)
  const location = failed.locations[0]
  assert.deepEqual(location.source, [1, 'value', 'kg'])
  assert.equal(bad.slice(location.start.offset, location.end.offset), '41')
})
