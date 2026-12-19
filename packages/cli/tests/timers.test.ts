import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import { cli, root, processRun } from './process.js'
import { project, pin } from './sessions.js'
import { parseArgv } from '../src/cli.js'
import { createRegistry, execute } from '../src/index.js'
import { localEnvironment } from '../src/node.js'
import {
  at,
  attach,
  compileGame,
  component,
  entity,
  every,
  emit,
  reject,
  frequency,
  game,
  increment,
  matching,
  rule,
  seconds,
  system,
  when,
} from '../../../src/engine/composition/index.ts'
const survey = game(
  entity(
    'West',
    component('frames', 0),
    component('ready', 1),
    component('samples', 0),
    component('marked', 0),
    rule('mark', when(at(seconds(0.05)), increment('marked', 1))),
    rule('sample', when(every(seconds(1 / 60)), increment('samples', 1))),
  ),
  entity('East', component('frames', 0)),
  system(
    'Shutter',
    matching('frames', 'ready'),
    rule('shoot', when(frequency(60), increment('frames', 1))),
  ),
)

const path = 'packages/cli/examples/survey.game.yaml'
const get = ['get', 'timers']
const inspect = ['inspect', 'timer']
const west = 'Shutter/West#shoot'
const east = 'Shutter/East#shoot'
const raw = JSON.stringify(survey)
const advance = (at: string) => ['--at', at]

test('actual trigger types, graph tie order and pending microsecond positions agree with the service and engine', async () => {
  const registry = createRegistry()
  const args = [...get, '--stdin', '--limit', '2', '--request-id', 'shutter', '--read-only']
  const page = cli(args, 0, raw)
  assert.deepEqual(
    await execute(
      parseArgv(args, registry, 'shutter').command,
      { ...localEnvironment('.'), stdin: async () => raw },
      registry,
    ),
    page,
  )
  assert.equal(page.value.tick, 0)
  assert.equal(page.value.matched, 3)
  const frame = page.value.items[1]
  assert.deepEqual(
    page.value.items.map((t: { rule: string }) => t.rule),
    ['West#sample', west],
  )
  assert.equal(page.value.items[0].due, 16667)
  assert.deepEqual(frame, {
    rule: west,
    entity: 'West',
    trigger: { kind: 'frequency', count: 60, window: 1 },
    path: ['systems', 0, 'rules', 0],
    due: 16667,
    origin: 0,
  })
  assert.equal(cli([...get, '--stdin', '--offset', '2'], 0, raw).value.items[0].rule, 'West#mark')
  assert.deepEqual(parse(readFileSync(root + path, 'utf8')), survey)
  const run = compileGame(survey).create()
  try {
    for (const [time, elapsed] of [
      [0.016667, '16667us'],
      [0.05, '50ms'],
      [1, '1s'],
    ] as const) {
      run.advanceTo(time)
      const state = cli([...get, '-f', path, ...advance(elapsed)]).value
      const snapshot = run.snapshot()
      assert.equal(state.tick, snapshot.tick)
      assert.deepEqual(
        state.items.map(({ rule, due, origin }: { rule: string; due: number; origin?: number }) => ({
          rule,
          due,
          ...(origin !== undefined && { origin }),
        })),
        [...snapshot.timers].sort((a, b) => a.due - b.due),
      )
    }
    assert.deepEqual(cli(['simulate', 'game', '-f', path, ...advance('1s')]).value.state, run.inspect())
    assert.equal(run.inspect().values['West.frames'], 60)
    assert.equal(run.inspect().values['West.samples'], 59)
  } finally {
    run.dispose()
  }
})

test('a consumed one-shot and a missing timer differ, and completion never dispatches a rule', () => {
  const args = ['--stdin', ...advance('50ms')]
  const finished = cli([...inspect, 'West#mark', ...args], 0, raw).value
  assert.equal(finished.due, null)
  assert.equal(finished.tick, 50000)
  assert.equal(finished.trigger.kind, 'at')
  assert.deepEqual(cli([...get, '--entity', 'East', ...args], 0, raw).value.items, [])
  assert.equal(cli([...get, '--entity', 'Missing', ...args], 1, raw).error.code, 'entity.missing')
  assert.equal(cli([...inspect, east, ...args], 1, raw).error.code, 'timer.missing')
  assert.deepEqual(
    JSON.parse(processRun(['complete', '--json', '--', 'inspect', 'timer', '--file', path, 'Sh']).stdout)
      .value,
    [west],
  )
  const empty = cli([...get, '-f', 'works/expedition.compose.yaml']).value
  assert.ok(
    empty.items.every((row: { trigger: { kind: string } }) =>
      ['every', 'frequency', 'at'].includes(row.trigger.kind),
    ),
  )
})

test('late ECS activation survives private reads, snapshot piping, revisions, import and rollback with its own origin', async (t) => {
  const { call, session, content } = await project(t)
  const start = call(['create', 'session', 'summit', '--stdin', ...advance('31123us')], 0, raw).value
  const attachEast = attach('East', component('ready', 1))
  const joined = call(
    ['apply', 'changes', ...session, '--stdin', ...pin(start.revision)],
    0,
    JSON.stringify([attachEast]),
  ).value
  const unchanged = await content()
  const frame = call([...inspect, east, ...session, '--read-only']).value
  assert.equal(frame.origin, 31123)
  assert.equal(frame.due, 47790)
  assert.equal(frame.session.revision, joined.revision)
  assert.equal(call([...get, ...session, '--entity', 'East']).value.matched, 1)
  assert.equal(call([...get, ...session, ...advance('2s')], 1).error.code, 'context.session')
  assert.equal(await content(), unchanged)
  const saved = call(['export', 'snapshot', ...session]).value
  const text = JSON.stringify(saved)
  const run = compileGame(survey).create()
  try {
    run.advanceTo(0.031123)
    assert.equal(run.edit(attachEast).ok, true)
    assert.deepEqual(saved, run.snapshot())
    run.advanceTo(1.031122)
    const before = call([...inspect, east, '--stdin', ...advance('1.031122s')], 0, text).value
    assert.equal(before.due, 1031123)
    assert.equal(before.origin, 31123)
    const fork = call(['import', 'session', 'fork', '--stdin'], 0, text).value
    const step = call(['step', 'session', 'fork', ...advance('1.031122s'), ...pin(fork.revision)]).value
    assert.equal(step.state.values['East.frames'], 59)
    assert.deepEqual(step.state, run.inspect())
    run.advanceTo(1.031123)
    const last = call(['step', 'session', 'fork', ...advance('1.031123s'), ...pin(step.revision)]).value
    assert.equal(last.state.values['East.frames'], 60)
    assert.deepEqual(call(['export', 'snapshot', '--session', 'fork']).value, run.snapshot())
    const reversed = call(
      ['rollback', 'session', 'fork', '--stdin', ...pin(last.revision)],
      0,
      text,
    ).value
    assert.equal(reversed.state.time, 0.031123)
    assert.deepEqual(call(['export', 'snapshot', '--session', 'fork']).value, saved)
    assert.equal(await content(), unchanged)
  } finally {
    run.dispose()
  }
})

test('a failed beat keeps the next sibling at the same tick and exposes only the requested page', () => {
  const demo = game(
    entity('Camera', when(frequency(3), reject('lens.closed')), when(frequency(3), emit('ready'))),
  )
  const failure = cli([...get, '--limit', '1', '--at', '1s', '--stdin'], 1, JSON.stringify(demo))
  assert.equal(failure.error.code, 'lens.closed')
  assert.equal(failure.error.context.consumed, true)
  const { timers } = failure.observed
  assert.deepEqual(Object.keys(timers).sort(), ['items', 'matched', 'tick'])
  assert.equal(timers.tick, 333333)
  assert.equal(timers.matched, 2)
  assert.equal(timers.items.length, 1)
  assert.equal(timers.items[0].rule, 'Camera#1')
  assert.equal(timers.items[0].due, timers.tick)
  const run = compileGame(demo).create()
  try {
    const initial = JSON.stringify(run.snapshot())
    const stopped = cli([...get, '--limit', '1', '--at', '1s', '--stdin'], 1, initial)
    assert.deepEqual(stopped.error, failure.error)
    const { diagnosticLocations: savedRanges, ...restored } = stopped.observed
    const { diagnosticLocations: gameRanges, ...original } = failure.observed
    assert.deepEqual(restored, original)
    const [[source]] = gameRanges
    const [[copy]] = savedRanges
    assert.deepEqual(copy.source, ['game', ...source.source])
    assert.equal(
      initial.slice(copy.start.offset, copy.end.offset),
      JSON.stringify(demo).slice(source.start.offset, source.end.offset),
    )
    assert.equal(run.tryAdvanceTo(1).ok, false)
    const checkpoint = JSON.stringify(run.snapshot())
    assert.deepEqual(cli([...get, '--limit', '1', '--stdin'], 0, checkpoint).value, timers)
    const missing = cli([...inspect, 'Camera#2', '--stdin'], 1, checkpoint)
    assert.equal(missing.error.code, 'timer.missing')
    assert.equal(missing.locations, undefined)
  } finally {
    run.dispose()
  }
})

test('reject invalid frequencies, conflicting replay inputs and forged snapshot positions with engine diagnostics', () => {
  for (const [count, code] of [
    [1.5, 'schema.invalid'],
    [1001, 'schedule.frequency'],
  ] as const) {
    const invalid = raw.replace('"count":60', '"count":' + count)
    const error = cli([...get, '--stdin'], 1, invalid)
    assert.equal(error.error.code, code)
    assert.deepEqual(error.locations[0].source, ['systems', 0, 'rules', 0, 'trigger', 'count'])
    assert.equal(
      invalid.slice(error.locations[0].start.offset, error.locations[0].end.offset),
      String(count),
    )
  }
  const saved = cli(['create', 'snapshot', '--stdin', ...advance('10ms')], 0, raw).value
  assert.equal(
    cli([...get, '--stdin', '--seed', '3'], 1, JSON.stringify(saved)).error.code,
    'input.conflict',
  )
  saved.timers.find((item: { rule: string }) => item.rule === west).origin = 1
  const bad = JSON.stringify(saved)
  const mismatch = cli([...get, '--stdin'], 1, bad)
  assert.deepEqual(mismatch.error, cli(['validate', 'snapshot', '--stdin'], 1, bad).error)
  assert.deepEqual(mismatch.locations[0].source, ['timers'])
})
