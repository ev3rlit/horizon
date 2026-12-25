import assert from 'node:assert/strict'
import test from 'node:test'
import {
  component,
  emit,
  entity,
  event,
  game,
  increment,
  when,
} from '../packages/engine/src/composition'
import { compileWorlds, manageWorlds, type WorldCommand } from '../packages/engine/src/worlds'
const rules = game(
  entity('Knight', component('hp', 100), when(event('guard'), increment('hp', 1), emit('blocked'))),
)
const project = compileWorlds({
  version: 1,
  definitions: [
    { id: 'battle', game: rules },
    { id: 'preview', game: rules, context: { language: 'ja' } },
  ],
  routes: [{ id: 'shield', from: 'preview', to: 'battle', output: 'blocked', event: 'guard' }],
  contexts: { version: 1, inputs: [{ id: 'language', type: 'string', default: 'ko' }] },
})
function start() {
  const live = project.create()
  const manager = manageWorlds(live)
  const dispatch = (source: 'cli' | 'editor') => (cmd: WorldCommand) => {
    const response = manager.dispatch(JSON.parse(JSON.stringify(cmd)), source)
    if (!response.ok) assert.fail(JSON.stringify(response.error))
    return response.value
  }
  const cli = dispatch('cli'),
    editor = dispatch('editor')
  cli({ op: 'create', id: 'A', definition: 'battle' })
  editor({ op: 'create', id: 'B', definition: 'preview' })
  const [a, b] = manager.frame().worlds.map((w) => w.handle)
  cli({ op: 'start', target: a })
  editor({ op: 'start', target: b })
  return { live, manager, cli, editor, a, b }
}
test('World Manager: CLI and editor address the same generation and share failure and inspection history', () => {
  const { live, manager, cli, editor, a, b } = start()
  editor({ op: 'pause', target: a })
  cli({ op: 'advance', seconds: 1 })
  cli({ op: 'step', target: a, count: 3 })
  assert.deepEqual(
    manager.frame().worlds.map((w) => [w.status, w.steps]),
    [
      ['paused', 3],
      ['running', 60],
    ],
  )
  const error = manager.dispatch({ op: 'pause', target: a }, 'cli')
  assert.ok(!error.ok)
  assert.equal(error.error.code, 'world.transition')
  const last = manager.frame().history.at(-1)!
  assert.deepEqual([last.target, last.error, last.source], [a, error.error, 'cli'])
  editor({ op: 'context', changes: [{ kind: 'set', key: 'language', value: 'en' }] })
  const [first, second] = manager.frame().worlds
  assert.deepEqual(
    first.contexts.map((c) => [c.value, c.provider]),
    [['en', 'runtime']],
  )
  assert.deepEqual(
    second.contexts.map((c) => [c.value, c.provider]),
    [['ja', b]],
  )
  assert.deepEqual(editor({ op: 'inspect', target: a }), cli({ op: 'inspect', target: a }))
  assert.deepEqual(cli({ op: 'profile', target: b }), live.profile(live.list()[1]))
  cli({ op: 'resume', target: a })
  editor({ op: 'stop', target: a })
  cli({ op: 'dispose', target: a })
  editor({ op: 'create', id: 'A', definition: 'battle' })
  const stale = manager.dispatch({ op: 'start', target: a }, 'cli')
  assert.ok(!stale.ok)
  assert.equal(stale.error.code, 'world.stale')
  assert.equal(manager.frame().worlds.at(-1)?.status, 'ready')
  assert.equal(JSON.parse(JSON.stringify(cli({ op: 'list' }))).history.at(-1).error.code, 'world.stale')
  live.close()
})
test('the same commands checkpoint, fork, diff, replay, restore and release their slots across clients', () => {
  const { live, manager, cli, editor, a, b } = start()
  editor({ op: 'connect', route: 'shield', from: b, to: a })
  cli({ op: 'post', target: b, event: 'guard' })
  editor({ op: 'advance', seconds: 0.1 })
  assert.equal(manager.frame().worlds[0].pending, 1)
  const saved = cli({ op: 'snapshot', target: a, slot: 'turn' })
  assert.equal(manager.saved('turn'), saved)
  assert.ok(Object.isFrozen(manager.saved('turn')!.simulation))
  cli({ op: 'fork', source: 'turn', id: 'branch' })
  const c = manager.frame().worlds.at(-1)!.handle
  editor({ op: 'step', target: c, count: 10 })
  assert.ok(JSON.parse(JSON.stringify(cli({ op: 'diff', before: 'turn', after: c }))).changes.length > 0)
  const replay = editor({ op: 'replay', source: 'turn', replay: { steps: 10, inputs: [] } })
  assert.deepEqual(JSON.parse(JSON.stringify(replay)).snapshot, cli({ op: 'snapshot', target: c }))
  cli({ op: 'restore', id: 'A', replace: a, source: 'turn' })
  const next = manager.frame().worlds[0]
  assert.notDeepEqual(next.handle, a)
  assert.deepEqual(editor({ op: 'snapshot', target: next.handle }), saved)
  assert.equal(manager.frame().connections.length, 0)
  cli({ op: 'forget', slot: 'turn' })
  assert.equal(manager.saved('turn'), undefined)
  assert.equal(manager.frame().slots.length, 0)
  assert.equal(manager.dispatch({ op: 'fork', id: 'missing', source: 'turn' }).ok, false)
  live.close()
})
test('command schema rejects unknown fields, stale endpoints, accessors and excess snapshots without mutation', () => {
  const { manager, live, a, b, cli } = start()
  const before = live.snapshot(live.list()[0])
  for (const input of [
    { op: 'pause', target: a, all: true },
    { op: 'step', target: a, count: -1 },
    { op: 'connect', from: b, to: { ...a, generation: 50 }, route: 'shield' },
    {
      get op() {
        return assert.fail('accessor')
      },
    },
  ])
    assert.equal(manager.dispatch(input).ok, false)
  assert.equal(live.connections().length, 0)
  assert.deepEqual(live.snapshot(live.list()[0]), before)
  for (let i = 0; i < 64; i++) cli({ op: 'snapshot', target: b, slot: 'slot' + i })
  assert.equal(manager.dispatch({ op: 'snapshot', target: a, slot: 'overflow' }).ok, false)
  assert.equal(manager.frame().slots.length, 64)
  assert.ok(manager.frame().history.length <= 64)
  live.close()
})

test('live frames pin the committed address and time even if a later command advances or replaces the world', () => {
  const { manager, live, a, cli, editor } = start()
  try {
    assert.deepEqual(manager.frame().history[0].target, a)
    editor({ op: 'pause', target: a })
    editor({ op: 'step', target: a, count: 12 })
    cli({ op: 'step', target: a, count: 3 })
    const frame = manager.frame()
    assert.deepEqual(frame.history.at(-2)?.result, {
      handle: a,
      time: 0.2,
      steps: 12,
      status: 'paused',
      pending: 0,
    })
    assert.equal(frame.worlds[0].steps, 15)
    cli({ op: 'reset', target: a })
    const reset = manager.frame().history.at(-1)!
    assert.deepEqual(reset.target, a)
    assert.deepEqual(reset.result?.handle, manager.frame().worlds[0].handle)
    assert.notEqual(reset.result?.handle.generation, a.generation)
    assert.equal(reset.result?.steps, 0)
    assert.deepEqual(
      frame.contexts.map(({ key, value, provider }) => [key, value, provider]),
      [['language', 'ko', null]],
    )
    editor({ op: 'context', changes: [{ kind: 'set', key: 'language', value: 'en' }] })
    assert.equal(manager.frame().contexts[0].value, 'en')
    assert.equal(frame.contexts[0].value, 'ko')
  } finally {
    live.close()
  }
})
