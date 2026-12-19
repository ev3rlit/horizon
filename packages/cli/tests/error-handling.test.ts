import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import {
  compileGame,
  game,
  entity,
  event,
  component,
  when,
  onError,
  recover,
  emit,
  fail,
  reject,
  increment,
  cue,
  seconds,
  type EngineIssue,
} from '../../../src/engine/composition/index.js'
import { parse } from 'yaml'
import { observe } from '../src/program.js'
import { processRun, root } from './process.js'
import { project, pin } from './sessions.js'

const shop = game(
  entity(
    'Counter',
    component('stock', 5),
    when(event('sell'), increment('stock', -1)),
    when(event('route'), recover(reject('shop.closed'), onError('shop.closed', emit('redirect')))),
    when(event('fallback'), recover(reject('dock.closed'), onError('dock.closed', fail('route.none')))),
  ),
)
const time = seconds(1)
const inputs = ['sell', 'route', 'fallback', 'sell'].map((id) => cue(time, id))
test('observation sends exactly one issue to each source lookup, never a row index or the other errors', () => {
  const arities: number[] = []
  const trace = observe(false, undefined, (...args) => {
    arities.push(args.length)
    return []
  })
  const run = compileGame(shop).create({ ...trace.observers, inputs })
  try {
    assert.equal(run.tryAdvanceTo(time).ok, false)
    const report = trace.report()
    assert.deepEqual(
      report.diagnostics.map((e) => e.code),
      ['shop.closed', 'dock.closed', 'route.none'],
    )
    assert.deepEqual(arities, [1, 1, 1])
  } finally {
    run.dispose()
  }
})

test('a failed handler retains both engine classifications and the consumed replay position without changing the issue', async (t) => {
  const { call, dir } = await project(t)
  assert.deepEqual(
    parse(await readFile(join(root, 'packages/cli/examples/ferry.game.yaml'), 'utf8')),
    shop,
  )
  assert.deepEqual(
    JSON.parse(await readFile(join(root, 'packages/cli/examples/ferry.replay.json'), 'utf8')),
    inputs,
  )
  await writeFile(join(dir, 'orders.json'), JSON.stringify(inputs))
  await writeFile(join(dir, 'route.json'), JSON.stringify([cue(time, 'route')]))
  const records: EngineIssue[] = [],
    handling: string[] = []
  const sim = compileGame(shop).create({
    inputs,
    onError: (e, h) => {
      records.push(e)
      handling.push(h)
    },
  })
  try {
    const before = sim.snapshot()
    const direct = sim.tryAdvanceTo(time)
    assert.ok(!direct.ok)
    assert.equal(sim.replayCursor, 3)
    assert.deepEqual(handling, ['handled', 'handled', 'unhandled'])
    for (const [args, doc] of [
      [['replay', 'game', '--replay', 'orders.json'], shop],
      [['create', 'snapshot', '--replay', 'orders.json'], shop],
      [['inspect', 'snapshot', '--at', '1s'], before],
    ] as const) {
      const { error, observed } = call([...args, '--stdin'], 1, JSON.stringify(doc, null, 2))
      assert.deepEqual(error, direct.error)
      assert.equal(error.cause?.code, 'dock.closed')
      assert.deepEqual(observed.diagnostics, records)
      assert.deepEqual(observed.diagnosticHandling, handling)
      assert.equal(observed.replayCursor, sim.replayCursor)
      assert.equal(observed.state.values['Counter.stock'], 4)
      assert.deepEqual(
        observed.outputs.map((e: { name: string }) => e.name),
        ['redirect'],
      )
      assert.equal(observed.diagnosticLocations.length, 3)
    }
    const success = call(
      ['simulate', 'game', '--stdin', '--replay', 'route.json'],
      0,
      JSON.stringify(shop),
    )
    assert.deepEqual(success.value.diagnosticHandling, ['handled'])
    assert.equal(success.value.diagnostics[0].code, 'shop.closed')
  } finally {
    sim.dispose()
  }
})

test('failure after wrapping the session journal reports only retained candidate data and cannot publish it', async (t) => {
  const { call, dir, path } = await project(t)
  // Same-tick delivery batches outputs before diagnostics. Separate ticks interleave them.
  for (const together of [true, false]) {
    const replay = Array.from({ length: 520 }, (_, i) =>
      cue(together ? time : seconds((i + 1) * 0.01), 'route'),
    )
    replay.push(cue(together ? time : seconds(6), 'fallback'))
    await writeFile(join(dir, 'many.json'), JSON.stringify(replay))
    const result = call(
      ['create', 'session', 'summit', '--stdin', '--at', '6s', '--replay', 'many.json'],
      1,
      JSON.stringify(shop),
    )
    const { observed } = result
    assert.equal(result.error.code, 'route.none')
    assert.equal(observed.applied, false)
    assert.equal(observed.replayCursor, replay.length)
    assert.equal(observed.omitted, 530)
    assert.equal(observed.outputs.length, together ? 0 : 255)
    assert.equal(observed.diagnostics.length, together ? 512 : 257)
    assert.equal(observed.diagnostics.length, observed.diagnosticHandling.length)
    assert.deepEqual(observed.diagnosticHandling.slice(-2), ['handled', 'unhandled'])
    assert.deepEqual(
      observed.diagnostics.slice(-2).map((entry: EngineIssue) => entry.code),
      ['dock.closed', 'route.none'],
    )
    assert.equal(observed.latest, undefined)
    await assert.rejects(readFile(path), { code: 'ENOENT' })
  }
})

test('session diagnostics retain handling on disk and the NDJSON wire, rejected changes stay private and legacy records remain readable', async (t) => {
  const { call, dir, path, content } = await project(t)
  const created = call(['create', 'session', 'summit', '--stdin'], 0, JSON.stringify(shop)).value
  const flags = ['--session', 'summit']
  const success = call(['send', 'event', 'route', ...flags, ...pin(created.revision)]).value
  const inspect = () => call(['inspect', 'entity', 'Counter', ...flags]).value
  assert.deepEqual(inspect().diagnosticHandling, ['handled'])
  const watch = ['watch', 'events', ...flags, '--filter', 'diagnostic.*']
  const events = call(watch).value.events
  assert.equal(events.length, 1)
  assert.equal(events[0].handling, 'handled')
  assert.deepEqual(events[0].data, inspect().diagnostics[0])
  const stream = processRun([...watch, '--project', dir, '--format', 'ndjson'])
  assert.equal(stream.status, 0)
  assert.equal(stream.stderr, '')
  assert.deepEqual(JSON.parse(stream.stdout), events[0])
  const before = await content()
  const failed = call(['send', 'event', 'fallback', ...flags, ...pin(success.revision)], 1)
  assert.equal(failed.observed.applied, false)
  assert.deepEqual(failed.observed.diagnosticHandling, ['handled', 'unhandled'])
  assert.deepEqual(
    failed.observed.diagnostics.map((item: EngineIssue) => item.code),
    ['dock.closed', 'route.none'],
  )
  assert.equal(failed.observed.replayCursor, 0)
  assert.deepEqual(call(watch).value.events, events)
  assert.equal(await content(), before)
  const legacy = JSON.parse(before)
  for (const row of legacy.history) delete row.handling
  await writeFile(path, JSON.stringify(legacy))
  assert.equal(inspect().diagnosticHandling, undefined)
  assert.deepEqual(inspect().diagnostics, [events[0].data])
  assert.equal(call(watch).value.events[0].handling, undefined)
})
