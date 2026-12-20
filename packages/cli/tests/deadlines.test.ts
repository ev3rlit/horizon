import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import {
  compileGame,
  compileGameResult,
  component,
  derive,
  deadline,
  emit,
  entity,
  event,
  game,
  gameTick,
  gameTime,
  payload,
  ref,
  related,
  rule,
  set,
  when,
  reject,
  restoreGameResult,
  cue,
  seconds,
} from '../../../src/engine/composition/index.js'
import { cli, processRun, root } from './process.js'
import { pin, project } from './sessions.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
const trigger = deadline(ref('due'))
const alarm = rule('notify', when(trigger, emit('ring', gameTick())))
const bell = game(
  entity(
    'Bell',
    component('due', 1000000),
    rule('arm', when(event('move'), set('due', payload()))),
    alarm,
  ),
)
const events = [
  cue(seconds(0.25), 'move', 500000),
  cue(seconds(0.4), 'move', 600000),
  cue(seconds(0.5), 'move', 500000),
  cue(seconds(0.625), 'move', 750000),
]
const get = ['get', 'timers']
const one = ['inspect', 'timer', 'Bell#notify']
const json = (v: unknown) => JSON.stringify(v)
const build = ['create', 'trigger', 'deadline']
const example = 'packages/cli/examples/bell.game.yaml'
const replay = 'packages/cli/examples/bell.replay.json'
test('declare deadline locations using the live engine and enumerate bound rule IDs', async () => {
  const local = cli([...build, 'due']).value
  assert.deepEqual(local, trigger)
  assert.deepEqual(cli([...build, 'Bell.due']).value, deadline(ref('Bell', 'due')))
  assert.deepEqual(cli([...build, 'due', '--via', 'bell']).value, deadline(related('bell', 'due')))
  assert.equal(cli([...build, 'due', '--fields', '-'], 1).error.code, 'input.conflict')
  assert.equal(cli([...build, 'Bell.due', '--via', 'bell'], 1).error.code, 'input.conflict')
  assert.deepEqual(cli([...build, 'Bell.Clock.due']).value, deadline(ref('Bell', 'Clock', 'due')))
  assert.deepEqual(cli([...build, 'due..bad'], 1).error.path, ['arguments', 'value'])
  const registry = createRegistry()
  const args = [...get, '--stdin', '--request-id', 'bell']
  const page = cli(args, 0, json(bell))
  const direct = await execute(
    parseArgv(args, registry, 'bell').command,
    {
      project: '.',
      permissions: ['read', 'execute', 'filesystem'],
      read: async () => assert.fail('read'),
      stdin: async () => json(bell),
    },
    registry,
  )
  assert.deepEqual(direct, page)
  assert.deepEqual(
    page.value.items.map((r: { rule: string; due: number }) => [r.rule, r.due]),
    [['Bell#notify', 1000000]],
  )
  assert.deepEqual(page.value.items[0].trigger, trigger)
  const choices = processRun(['complete', '--', 'inspect', 'timer', '-f', example, 'Bell#'])
  assert.equal(choices.stdout, 'Bell#notify\n')
})

test('replacement, cancellation, rearming and restoration match the same engine snapshots and single emitted tick', () => {
  assert.deepEqual(parse(readFileSync(root + example, 'utf8')), bell)
  assert.deepEqual(JSON.parse(readFileSync(root + replay, 'utf8')), events)
  const plan = compileGame(bell)
  const outputs: unknown[] = []
  const run = plan.prepare({ inputs: events, onEmit: (e) => outputs.push(e) })
  const flags = ['-f', example, '--replay', replay]
  try {
    for (const [tick, expected] of [
      [0, 1000000],
      [250000, 500000],
      [400000, 600000],
      [500000, null],
      [625000, 750000],
      [750000, null],
    ] as const) {
      run.advanceToTick(tick)
      const at = ['--at', tick / 1000 + 'ms']
      const view = cli([...one, ...flags, ...at]).value
      assert.equal(view.tick, tick)
      assert.equal(view.due, expected)
      const snapshot = run.snapshot()
      assert.equal(view.due, snapshot.timers[0]?.due ?? null)
      if (tick === 500000) assert.equal(cli([...get, '--stdin'], 0, json(snapshot)).value.matched, 0)
      if (tick === 625000) {
        assert.deepEqual(cli(['create', 'snapshot', ...flags, ...at]).value, snapshot)
        const saved = json(snapshot)
        const restored = cli(['inspect', 'snapshot', '--stdin', '--at', '2s'], 0, saved).value
        assert.deepEqual(
          restored.outputs.map((o: { value: number }) => o.value),
          [750000],
        )
        const forged = { ...snapshot, timers: [{ ...snapshot.timers[0], due: 1000000 }] }
        const failure = restoreGameResult(forged)
        assert.ok(!failure.ok)
        assert.deepEqual(cli([...get, '--stdin'], 1, json(forged)).error, failure.error)
      }
    }
    run.advanceToTick(2000000)
    assert.equal(outputs.length, 1)
    assert.deepEqual(cli(['replay', 'game', ...flags, '--at', '2s']).value.outputs, outputs)
  } finally {
    run.dispose()
  }
})
test('session commands distinguish disarmed timers and preserve the last commit after invalid deadlines', async (t) => {
  const { call, session, content } = await project(t)
  const first = call(['create', 'session', 'summit', '--stdin', '--tick', '9'], 0, json(bell)).value
  const send = (value: number, revision: string) => [
    'send',
    'event',
    'move',
    '--value',
    String(value),
    ...session,
    ...pin(revision),
  ]
  const idle = call(send(0, first.revision)).value
  assert.equal(call([...one, ...session]).value.due, null)
  const armed = call(send(10, idle.revision)).value
  assert.equal(call([...one, ...session]).value.due, 10)
  const stable = await content()
  for (const invalid of [-1, 9.5]) {
    assert.equal(call(send(invalid, armed.revision), 1).error.code, 'schedule.deadline')
    assert.equal(await content(), stable)
  }
  const hit = call(['step', 'session', 'summit', '--tick', '10', ...pin(armed.revision)]).value
  assert.equal(hit.tick, 10)
  const log = call(['watch', 'events', ...session, '--after', String(armed.latest)]).value.events
  assert.deepEqual(
    log
      .filter((e: { event: string }) => e.event === 'output.ring')
      .map((e: { data: { value: number } }) => e.data.value),
    [10],
  )
  assert.equal(call([...get, ...session]).value.matched, 0)
})
test('continuous sources fail linking and a rejected deadline leaves its same-tick sibling pending', () => {
  const invalid = game(entity('Bell', derive('due', gameTime()), alarm))
  const problem = compileGameResult(invalid)
  assert.ok(!problem.ok)
  assert.equal(problem.error.code, 'schedule.continuous')
  assert.deepEqual(cli([...get, '--stdin'], 1, json(invalid)).error, problem.error)
  const busy = game(
    entity('Bell', component('due', 1), rule('check', when(trigger, reject('bell.busy'))), alarm),
  )
  const rejected = cli([...get, '--stdin', '--at', '2us'], 1, json(busy))
  assert.equal(rejected.error.code, 'bell.busy')
  assert.deepEqual(
    rejected.observed.timers.items.map((r: { rule: string; due: number }) => [r.rule, r.due]),
    [['Bell#notify', 1]],
  )
})
