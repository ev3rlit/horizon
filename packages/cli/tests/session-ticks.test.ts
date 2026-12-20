import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import {
  game,
  entity,
  component,
  derive,
  gameTick,
  when,
  event,
  sequence,
  set,
  wait,
  microseconds,
  emit,
  add,
  ref,
  multiply,
  compileGame,
} from '../../../src/engine/composition/index.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { localEnvironment } from '../src/node.js'
import { pin, project } from './sessions.js'
import { cli, root } from './process.js'
const stopwatch = game(
  entity(
    'Stopwatch',
    derive('tick', gameTick()),
    component('start', 0),
    when(
      event('start'),
      sequence(
        set('start', gameTick()),
        wait(microseconds(1001)),
        emit('elapsed', add(gameTick(), multiply(-1, ref('start')))),
      ),
    ),
  ),
)
const end = Number.MAX_SAFE_INTEGER - 86400e6
const tick = (value: number) => ['--tick', String(value)]
const step = ['step', 'session', 'summit']
const create = ['create', 'session', 'summit', '--stdin']
const json = JSON.stringify

test('a committed microsecond advances exactly once even when adjacent instants share a seconds value', async (t) => {
  const { dir, call, content, session, flags } = await project(t)
  const origin = end - 1002,
    before = end - 2,
    due = end - 1
  assert.equal(before / 1e6, due / 1e6)
  const run = compileGame(stopwatch).create()
  try {
    const first = call([...create, ...tick(origin)], 0, json(stopwatch)).value
    run.advanceToTick(origin)
    assert.equal(first.tick, run.tick)
    assert.deepEqual(first.state, run.inspect())
    const pending = call(['send', 'event', 'start', ...session, ...pin(first.revision)]).value
    run.send('start')
    const ready = call([...step, ...tick(before), ...pin(pending.revision)]).value
    run.advanceToTick(before)
    assert.equal(ready.tick, before)
    assert.equal(ready.state.values['Stopwatch.tick'], before)
    assert.equal(run.nextTick, due)
    assert.deepEqual(call(['export', 'snapshot', ...session]).value, run.snapshot())
    assert.equal(call(['inspect', 'session', 'summit']).value.tick, before)
    const saved = await content()
    const args = [...step, ...tick(due), ...pin(ready.revision)]
    const preview = call([...args, '--dry-run', '--read-only']).value
    assert.equal(await content(), saved)
    const registry = createRegistry()
    const { command } = parseArgv([...args, ...flags], registry, 'due')
    const result = await execute(command, localEnvironment(dir), registry)
    assert.ok(result.ok, JSON.stringify(result))
    assert.deepEqual(result.value, { ...preview, applied: true })
    run.advanceToTick(due)
    assert.equal(preview.tick, due)
    assert.equal(preview.state.time, ready.state.time)
    assert.deepEqual(preview.state, run.inspect())
    assert.deepEqual(call(['export', 'snapshot', ...session]).value, run.snapshot())
    const last = call([...step, ...tick(end), ...pin(preview.revision)]).value
    const history = call(['watch', 'events', ...session, '--after', String(ready.latest)]).value.events
    assert.deepEqual(
      history
        .filter((e: { event: string }) => e.event === 'output.elapsed')
        .map((e: { data: { value: number } }) => e.data.value),
      [1001],
    )
    assert.deepEqual(
      history
        .filter((e: { event: string }) => e.event === 'session.stepped')
        .map((e: { data: { tick: number } }) => e.data.tick),
      [due, end],
    )
    const unchanged = await content()
    const back = call([...step, ...tick(before), ...pin(last.revision)], 1)
    assert.equal(back.error.code, 'runtime.time')
    assert.equal(back.observed.applied, false)
    assert.equal(back.observed.tick, end)
    assert.equal(
      call([...step, ...tick(end), ...pin(ready.revision)], 1).error.code,
      'revision.conflict',
    )
    assert.equal(await content(), unchanged)
  } finally {
    run.dispose()
  }
})

test('tick zero, elapsed time and integer bounds have one unambiguous transport', async (t) => {
  const { call, content } = await project(t)
  const initial = call([...create, ...tick(0)], 0, json(stopwatch)).value
  assert.equal(initial.tick, 0)
  const saved = await content()
  for (const bad of [-1, 0.5, end + 1, Number.MAX_SAFE_INTEGER + 1])
    assert.equal(call([...step, ...tick(bad), ...pin(initial.revision)], 1).error.code, 'schema.invalid')
  for (const argv of [create, step])
    assert.equal(
      cli([...argv, '--at', '0s', ...tick(0), '--emit-command'], 1).error.code,
      'input.conflict',
    )
  assert.equal(cli([...step, '--emit-command'], 1).error.code, 'input.required')
  assert.equal(await content(), saved)
  const next = call([...step, '--at', '2ms', ...pin(initial.revision)]).value
  assert.equal(next.tick, 2000)
  assert.equal(next.state.time, 0.002)
  assert.deepEqual(
    parse(readFileSync(root + 'packages/cli/examples/stopwatch.game.yaml', 'utf8')),
    stopwatch,
  )
})
