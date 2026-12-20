import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { parse } from 'yaml'
import {
  add,
  after,
  atomic,
  bounds,
  changed,
  compileGame,
  compileGameResult,
  component,
  cue,
  decreased,
  derive,
  emit,
  entity,
  event,
  game,
  gameTime,
  increased,
  increment,
  multiply,
  parallel,
  payload,
  ref,
  related,
  reject,
  rule,
  seconds,
  when,
} from '../../../src/engine/composition/index.js'
import { clock, instant } from '../../../src/engine/chrono/index.js'
import { cli, root, processRun } from './process.js'
import { createRegistry, execute } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
const source = 'packages/cli/examples/health.game.yaml'
const replay = 'packages/cli/examples/health.replay.json'
const observe = ['create', 'trigger', 'changed']
const json = (value: unknown) => JSON.stringify(value)
const health = ref('Beacon', 'health')
const damage = add(payload('before'), multiply(-1, payload('after')))
const beacon = entity(
  'Beacon',
  component('health', 30, bounds(0, 30)),
  rule('adjustHealth', when(event('adjust'), increment('health', payload()))),
)
const screen = entity(
  'Panel',
  rule(
    'hit',
    when(
      decreased(health),
      emit('hit', damage),
      after(seconds(0.5), emit('remaining', payload('after'))),
    ),
  ),
  rule('restore', when(increased(health), emit('recovered', payload('after')))),
)
const stage = game(beacon, screen)
const inputs = [-25, -25, -25, 10].map((value, i) =>
  cue(seconds((i + 1) * 0.125), 'adjust', value, 'Beacon'),
)

test('use the public change direction and target, with no file reader and no synthetic input event', async () => {
  const registry = createRegistry()
  for (const [args, expected] of [
    [['health'], changed(ref('health'))],
    [['health', '--direction', 'any', '--via', 'guard'], changed(related('guard', 'health'))],
    [['Beacon.health', '--direction', 'increase'], increased(health)],
    [['health', '--direction', 'decrease', '--via', 'guard'], decreased(related('guard', 'health'))],
  ] as const) {
    const argv = [...observe, ...args, '--request-id', 'health']
    const actual = cli(argv)
    assert.deepEqual(actual.value, expected)
    const result = await execute(
      parseArgv(argv, registry, 'health').command,
      { project: '.', permissions: ['read'], read: async () => assert.fail('read') },
      registry,
    )
    assert.deepEqual(result, actual)
  }
  assert.equal(cli([...observe, 'health', '--direction', 'up'], 1).error.code, 'schema.invalid')
  assert.equal(cli([...observe, 'Beacon.health', '--via', 'guard'], 1).error.code, 'input.conflict')
  assert.equal(cli([...observe, 'health', '--fields', '-'], 1).error.code, 'input.conflict')
  assert.equal(
    cli(['create', 'trigger', 'deadline', 'due', '--direction', 'any'], 1).error.code,
    'input.conflict',
  )
  const names = processRun(['complete', '--', ...observe, 'health', '--direction', ''])
  assert.deepEqual(names.stdout.trim().split('\n').sort(), ['any', 'decrease', 'increase'])
})
test('the declared health monitor observes settled values and deferred effects keep the correct before/after pair through snapshot restore', () => {
  const trigger = cli([...observe, 'Beacon.health', '--direction', 'decrease']).value
  assert.deepEqual(trigger, decreased(health))
  assert.deepEqual(parse(readFileSync(root + source, 'utf8')), stage)
  assert.deepEqual(JSON.parse(readFileSync(root + replay, 'utf8')), inputs)
  const file = ['-f', source]
  assert.deepEqual(
    cli(['get', 'events', ...file]).value.map((x: { id: string }) => x.id),
    ['adjust'],
  )
  const linked = cli(['explain', 'rule', 'Panel#hit', ...file]).value
  assert.deepEqual(linked.watches, ['Beacon.health'])
  assert.deepEqual(linked.trigger, trigger)
  assert.deepEqual(cli(['export', 'rule', 'Panel#hit', ...file, '--emit', 'trigger']).value, trigger)
  const delivered: unknown[] = []
  const run = compileGame(stage).create({ inputs, onEmit: (e) => delivered.push(e) })
  try {
    const args = [...file, '--replay', replay]
    run.advanceToTick(500000)
    const saved = cli(['create', 'snapshot', ...args, '--tick', '500000']).value
    assert.deepEqual(saved, run.snapshot())
    assert.deepEqual(
      saved.flow.nodes.map((node) => 'payload' in node && node.payload),
      [
        { before: 30, after: 5 },
        { before: 5, after: 0 },
      ],
    )
    assert.equal(cli(['get', 'timers', '--stdin'], 0, json(saved)).value.matched, 0)
    const n = delivered.length
    run.advanceToTick(750000)
    const actual = cli(['replay', 'game', ...args, '--tick', '750000']).value
    assert.deepEqual(actual.state, run.inspect())
    assert.deepEqual(actual.outputs, delivered)
    assert.deepEqual(
      actual.outputs.map((o: { name: string; value: number }) => [o.name, o.value]),
      [
        ['hit', 25],
        ['hit', 5],
        ['recovered', 10],
        ['remaining', 5],
        ['remaining', 0],
      ],
    )
    const resumed = cli(['inspect', 'snapshot', '--stdin', '--tick', '750000'], 0, json(saved)).value
    assert.deepEqual(resumed.outputs, delivered.slice(n))
    assert.deepEqual(resumed.state, run.inspect())
    const first = saved.flow.nodes[0]
    assert.ok(first.kind === 'next' && typeof first.payload === 'object')
    first.payload.after = 40
    assert.equal(
      cli(['inspect', 'snapshot', '--stdin'], 1, json(saved)).error.code,
      'runtime.continuation',
    )
  } finally {
    run.dispose()
  }
})
test('an unchanged wave and a rolled back reaction never publish a phantom change', () => {
  const trigger = cli([...observe, 'level']).value
  const unit = game(
    entity(
      'Well',
      component('level', 5),
      when(event('balance'), parallel(increment('level', 1), increment('level', -1))),
      when(event('spill'), atomic(increment('level', -5), reject('well.closed'))),
      when(trigger, emit('water', payload('after'))),
    ),
  )
  for (const name of ['balance', 'spill']) {
    const program = {
      kind: 'scenario',
      version: 1,
      game: unit,
      inputs: [cue(seconds(0), name)],
      seed: 0,
      clock: clock(instant('2026-12-20T00:00:00Z')),
    }
    const direct = compileGame(unit).prepare({ inputs: program.inputs })
    try {
      const result = direct.tryAdvanceToTick(0)
      const response = cli(['simulate', 'scenario', '--stdin'], result.ok ? 0 : 1, json(program))
      if (!result.ok) assert.deepEqual(response.error, result.error)
      const frame = result.ok ? response.value : response.observed
      assert.deepEqual(frame.state, direct.inspect())
      assert.deepEqual(frame.outputs, [])
    } finally {
      direct.dispose()
    }
  }
})
test('continuous watched columns and an unbound payload keep the original engine code and source', () => {
  const watch = cli([...observe, 'elapsed']).value
  const continuous = game(
    entity('Clock', derive('elapsed', gameTime()), when(watch, emit('now', payload('after')))),
  )
  const unknown = game(
    entity('Clock', component('elapsed', 0), when(watch, emit('now', payload('typo')))),
  )
  for (const item of [continuous, unknown]) {
    const result = compileGameResult(item)
    assert.ok(!result.ok)
    const bad = cli(['compile', 'game', '--stdin'], 1, json(item))
    assert.deepEqual(bad.error, result.error)
    assert.deepEqual(bad.locations[0].source, result.error.path)
  }
})
