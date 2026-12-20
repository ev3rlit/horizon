import assert from 'node:assert/strict'
import test from 'node:test'
import { copyFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { batch, message, restoreGame } from '../../../src/engine/composition/index.js'
import { parseArgv } from '../src/cli.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import { root } from './process.js'
import { project, pin } from './sessions.js'

const send = ['send', 'batch', '--session', 'summit', '--stdin']
const load = message('receive', { crates: 3, kg: 2.5 }, 'West')
const adjust = message('adjust', -1.5, 'West')
const manifest = batch(load, adjust)
const input = JSON.stringify(manifest)
const ticket = message('sell')
const route = message('route')
const fallback = message('fallback')
const create = ['create', 'session', 'summit', '-f', 'game.yaml']

test('publish a whole batch at the saved time in one generation and agree with direct sends and the SDK preview', async (t) => {
  const { dir, call, session, flags, content } = await project(t)
  await copyFile(root + 'packages/cli/examples/cargo.game.yaml', join(dir, 'game.yaml'))
  const first = call([...create, '--at', '500ms']).value
  const bytes = await content()
  const registry = createRegistry()
  const preview = [...send, '--dry-run', '--read-only', ...pin(first.revision)]
  const sdk = await execute(
    parseArgv([...preview, ...flags], registry, 'manifest').command,
    localEnvironment(dir, { stdin: async () => input }),
    registry,
  )
  assert.ok(sdk.ok)
  const expected = call(preview, 0, input).value
  assert.deepEqual(sdk.value, expected)
  assert.equal(expected.applied, false)
  assert.equal(await content(), bytes)
  const run = restoreGame(JSON.parse(bytes).checkpoint)
  try {
    const rows = manifest.items.map(({ event, entity, value }) => ({
      event,
      entity,
      outputs: run.send(event, value, entity),
    }))
    const done = call([...send, ...pin(first.revision)], 0, input).value
    assert.deepEqual(done, { ...expected, applied: true })
    assert.deepEqual(done.delivery, { items: rows, remaining: 0 })
    assert.equal(done.state.time, 0.5)
    assert.equal(done.generation, 2)
    assert.deepEqual(done.state, run.inspect())
    assert.deepEqual(call(['export', 'snapshot', ...session]).value, run.snapshot())
    const saved = JSON.parse(await content())
    assert.deepEqual(saved.history.at(-1), {
      generation: 2,
      sequence: done.latest,
      event: 'session.batched',
      data: { time: 0.5, tick: 500000, count: 2 },
    })
    assert.ok(saved.history.slice(1).every((e: { generation: number }) => e.generation === 2))
    const next = call(['step', 'session', 'summit', '--at', '1.5s', ...pin(done.revision)]).value
    run.advanceTo(1.5)
    assert.deepEqual(next.state, run.inspect())
    assert.equal(next.state.values['West.loaded'], 6)
    assert.equal(
      call(['watch', 'events', ...session, '--filter', 'output.weighed']).value.events.length,
      1,
    )
  } finally {
    run.dispose()
  }
})

test('an unhandled delivery discards the entire candidate including outputs and the journal for either policy', async (t) => {
  const { dir, call, session, content } = await project(t)
  await copyFile(root + 'packages/cli/examples/ferry.game.yaml', join(dir, 'game.yaml'))
  const first = call(create).value
  const before = await content()
  const args = [...send, ...pin(first.revision)]
  const sales = batch(ticket, route, fallback, ticket)
  for (const onError of ['stop', 'continue'] as const) {
    const failed = call([...args, '--on-error', onError], 1, JSON.stringify(sales))
    assert.equal(failed.error.code, 'route.none')
    assert.equal(failed.error.cause.code, 'dock.closed')
    assert.equal(failed.observed.applied, false)
    assert.deepEqual(failed.observed.diagnosticHandling, ['handled', 'handled', 'unhandled'])
    assert.equal(failed.observed.outputs, undefined)
    const direct = restoreGame(JSON.parse(before).checkpoint)
    try {
      const q = unwrap(direct.eventBuffer())
      unwrap(q.append(sales))
      assert.deepEqual(failed.observed.delivery, unwrap(q.drain({ onError })))
      assert.deepEqual(failed.observed.state, direct.inspect())
      assert.deepEqual(failed.observed.pending, unwrap(q.pending()))
      assert.deepEqual(failed.observed.inputLocations[0].source, ['items', 2])
    } finally {
      direct.dispose()
    }
    assert.equal(await content(), before)
    assert.deepEqual(
      call(['watch', 'events', ...session, '--after', String(first.latest)]).value.events,
      [],
    )
  }
  const invalid = call(args, 1, JSON.stringify(batch(ticket, message('noSale'))))
  assert.equal(invalid.error.code, 'input.event')
  assert.deepEqual(invalid.locations[0].source, ['items', 1])
  assert.equal(invalid.observed.applied, false)
  assert.equal(await content(), before)
  const fixed = call(args, 0, JSON.stringify(batch(ticket, route, ticket))).value
  assert.equal(fixed.state.values['Counter.stock'], 3)
  assert.equal(fixed.delivery.items[1].outputs.length, 1)
  const events = call(['watch', 'events', ...session, '--after', String(first.latest)]).value.events
  const names = events.map((e: { event: string }) => e.event)
  for (const event of ['output.redirect', 'diagnostic.shop.closed', 'session.batched'])
    assert.equal(names.filter((name: string) => name === event).length, 1)
  assert.ok(!names.includes('diagnostic.route.none'))
})

test('write guards precede consumption, verify empty and invalid batches, and never leave a partial file', async (t) => {
  const { dir, call, content, flags } = await project(t)
  await copyFile(root + 'packages/cli/examples/cargo.game.yaml', join(dir, 'game.yaml'))
  const first = call(create).value
  const before = await content()
  const args = [...send, ...pin(first.revision)]
  for (const [command, code] of [
    [['send', 'batch', '--stdin'], 'context.session'],
    [send, 'revision.required'],
    [[...send, ...pin('wrong')], 'revision.conflict'],
    [[...args, '--read-only'], 'permission.denied'],
  ] as const)
    assert.equal(call([...command], 1, '{').error.code, code)
  const registry = createRegistry()
  let reads = 0
  const stop = new AbortController()
  const env = localEnvironment(dir, {
    signal: stop.signal,
    stdin: async () => {
      reads++
      stop.abort()
      return input
    },
  })
  const broken = await execute(
    parseArgv([...args, ...flags], registry, 'aborted').command,
    env,
    registry,
  )
  assert.ok(!broken.ok)
  assert.equal(broken.error.code, 'command.cancelled')
  assert.equal(reads, 1)
  const empty = call(args, 0, JSON.stringify(batch())).value
  assert.equal(empty.applied, false)
  assert.equal(empty.revision, first.revision)
  assert.equal(empty.generation, first.generation)
  const wrong = call(
    args,
    1,
    JSON.stringify(batch(adjust, message('receive', { crates: 2, kg: 400 }, 'West'))),
  )
  assert.deepEqual(wrong.locations[0].source, ['items', 1, 'value', 'kg'])
  assert.equal(await content(), before)
  const file = 'orders.json'
  await writeFile(join(dir, file), input)
  const command = parseArgv(
    ['send', 'batch', '--session', 'summit', '-f', file, ...pin(first.revision), ...flags],
    registry,
    'race',
  ).command
  const results = await Promise.all([
    execute(command, localEnvironment(dir), registry),
    execute(command, localEnvironment(dir), registry),
  ])
  assert.equal(results.filter((x) => x.ok).length, 1)
  const lost = results.find((x) => !x.ok)
  assert.ok(lost && !lost.ok && ['revision.busy', 'revision.conflict'].includes(lost.error.code))
  assert.equal(JSON.parse(await content()).generation, 2)
  assert.equal(call(['inspect', 'session', 'summit']).value.state.values['West.stock'], 3)
  assert.equal((await readdir(dir)).length, 4)
})
