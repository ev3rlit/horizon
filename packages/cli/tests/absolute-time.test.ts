import assert from 'node:assert/strict'
import test from 'node:test'
import { clock, instant } from '../../../src/engine/chrono/index.js'
import {
  compileGame,
  component,
  deadline,
  derive,
  emit,
  entity,
  game,
  gameTick,
  ref,
  reject,
  rule,
  when,
} from '../../../src/engine/composition/index.js'
import { cli } from './process.js'
import { project, pin } from './sessions.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
const end = Number.MAX_SAFE_INTEGER - 86400e6,
  before = end - 2,
  due = end - 1
const notify = rule('notify', when(deadline(ref('due')), emit('ring', gameTick())))
const bell = game(entity('Bell', component('due', due), derive('now', gameTick()), notify))
const story = {
  kind: 'scenario',
  version: 1,
  seed: 2,
  clock: clock(instant('2026-12-20T00:00:00Z')),
  game: bell,
  inputs: [],
}
const json = (v: unknown) => JSON.stringify(v)
const tick = (n: number) => ['--tick', String(n)]
const start = ['simulate', 'game', '--stdin']
const snapshot = ['create', 'snapshot', '--stdin']
const restore = ['inspect', 'snapshot', '--stdin']
test('advance to distinct adjacent ticks in a detached game, a replay and a restored checkpoint', async () => {
  assert.equal(before / 1e6, due / 1e6)
  const output: unknown[] = []
  const run = compileGame(bell).create({ onEmit: (e) => output.push(e) })
  try {
    run.advanceToTick(before)
    const earlier = cli([...start, ...tick(before)], 0, json(bell)).value
    assert.deepEqual(earlier.state, run.inspect())
    assert.equal(earlier.tick, before)
    assert.deepEqual(earlier.outputs, [])
    const saved = cli([...snapshot, ...tick(before)], 0, json(bell)).value
    assert.deepEqual(saved, run.snapshot())
    assert.deepEqual(saved.timers, [{ rule: 'Bell#notify', due }])
    run.advanceToTick(due)
    const resumed = cli([...restore, ...tick(due)], 0, json(saved)).value
    const later = cli([...start, ...tick(due)], 0, json(bell)).value
    assert.equal(earlier.state.time, later.state.time)
    assert.equal(output.length, 1)
    for (const result of [later, resumed]) {
      assert.equal(result.tick, due)
      assert.deepEqual(result.state, run.inspect())
      assert.deepEqual(result.outputs, output)
    }
    const registry = createRegistry()
    const direct = await execute(
      parseArgv(['replay', 'game', '-f', 'bell.json', '--replay', '-', ...tick(due)], registry, 'exact')
        .command,
      {
        project: '.',
        permissions: ['read', 'filesystem', 'execute'],
        read: async () => json(bell),
        stdin: async () => '[]',
      },
      registry,
    )
    assert.ok(direct.ok)
    assert.deepEqual(direct.value, later)
    assert.deepEqual(cli([...snapshot, ...tick(due)], 0, json(bell)).value, run.snapshot())
    const backwards = cli([...restore, ...tick(before)], 1, json(run.snapshot()))
    assert.equal(backwards.error.code, 'runtime.time')
    assert.equal(backwards.observed.tick, due)
  } finally {
    run.dispose()
  }
})
test('calendar coverage does not discard a valid game result or strand a long-lived session', async (t) => {
  const { call, session, content } = await project(t)
  const open = ['create', 'session', 'summit', '--stdin']
  const first = call([...open, ...tick(86400e6)], 0, json(story)).value
  assert.match(first.worldTime, /2026-12-21T00:00:00/)
  const next = call(['step', 'session', 'summit', ...tick(86400e6 + 1), ...pin(first.revision)]).value
  assert.equal(next.tick, 86400e6 + 1)
  assert.equal(next.worldTime, undefined)
  assert.equal(next.clockError.code, 'clock.range')
  const saved = await content()
  assert.equal(call(['inspect', 'session', 'summit']).value.clockError.code, 'clock.range')
  assert.equal(call(['export', 'snapshot', ...session]).value.tick, 86400e6 + 1)
  assert.equal(await content(), saved)
  const atZero = cli(['simulate', 'scenario', '--stdin', ...tick(0)], 0, json(story)).value
  assert.match(atZero.time, /2026-12-20T00:00:00/)
  const absolute = cli(['replay', 'scenario', '--stdin', ...tick(due)], 0, json(story)).value
  assert.equal(absolute.tick, due)
  assert.equal(absolute.time, undefined)
  assert.equal(absolute.clockError.code, 'clock.range')
  assert.equal(absolute.clockError.context.tick, due)
  assert.equal(absolute.outputs[0].value, due)
})

test('invalid ticks, ambiguous requests and an interruption keep their exact boundary', () => {
  const input = json(bell)
  for (const args of [snapshot, start, restore]) {
    assert.equal(
      cli([...args, '--at', '0s', '--tick', '0', '--emit-command'], 1).error.code,
      'input.conflict',
    )
    for (const n of [-1, 0.5, end + 1])
      assert.deepEqual(cli([...args, ...tick(n), '--emit-command'], 1).error.path, ['arguments', 'tick'])
  }
  const raw = cli([...start, '--at', '0s'], 0, input).value
  assert.equal(Object.hasOwn(raw, 'tick'), false)
  assert.equal(cli([...start, ...tick(0)], 0, input).value.tick, 0)
  const busy = game(
    entity('Bell', component('due', due), when(deadline(ref('due')), reject('bell.wait')), notify),
  )
  const direct = compileGame(busy).create()
  const interrupted = direct.tryAdvanceToTick(end)
  assert.ok(!interrupted.ok)
  const halted = direct.inspect()
  assert.deepEqual(direct.snapshot().timers, [{ rule: 'Bell#notify', due }])
  direct.dispose()
  for (const args of [start, snapshot]) {
    const error = cli([...args, ...tick(end)], 1, json(busy))
    assert.equal(error.error.code, 'bell.wait')
    assert.equal(error.observed.tick, due)
    assert.deepEqual(error.observed.state, halted)
    assert.deepEqual(error.error, interrupted.error)
    assert.deepEqual(error.observed.outputs, [])
  }
})
