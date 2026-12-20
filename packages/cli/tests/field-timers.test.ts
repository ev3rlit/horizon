import assert from 'node:assert/strict'
import test from 'node:test'
import {
  entity,
  game,
  component,
  compileGame,
  ref,
  deadline,
  emit,
  when,
  boost,
  seconds,
  at,
} from '../../../src/engine/composition/index.js'
import { cli } from './process.js'

const due = ref('Bell', 'Schedule', 'due')
const radius = ref('Bell', 'Sound', 'radius')
const mark = deadline(due)
const layer = boost(radius, 2, seconds(1))
const model = game(
  entity(
    'Bell',
    component('Schedule', { type: 'struct', fields: { due: { type: 'integer', default: 1000000 } } }),
    component('Sound', { type: 'struct', fields: { radius: { type: 'number', default: 3 } } }),
    when(mark, emit('Rang', radius)),
    when(at(seconds(0.5)), layer),
  ),
)
const input = JSON.stringify(model)
test('a deadline and temporary boost use the same nested field paths as ordinary effects', () => {
  const trigger = ['create', 'trigger', 'deadline']
  assert.deepEqual(cli([...trigger, 'Bell.Schedule.due']).value, mark)
  assert.deepEqual(cli([...trigger, 'Bell.Schedule..due'], 1).error.path, ['arguments', 'value'])
  const create = ['create', 'boost', 'Bell.Sound.radius', '--duration', '1s', '--value', '2']
  assert.deepEqual(cli(create).value, layer)
  assert.equal(cli([...create, '--via', 'source'], 1).error.code, 'input.conflict')
  assert.equal(
    cli(['create', 'boost', 'Bell.Sound..radius', '--duration', '1s', '--value', '2'], 1).ok,
    false,
  )
})
test('the timer rings once with the boosted field, and expiration restores its source value', () => {
  const events: unknown[] = []
  const run = compileGame(model).create({ onEmit: (e) => events.push(e) })
  try {
    run.advanceTo(1)
    const whenActive = cli(['inspect', 'entity', 'Bell', '--stdin', '--at', '1s'], 0, input).value
    assert.deepEqual(whenActive.outputs, events)
    assert.deepEqual(events, [{ time: 1, rule: 'Bell#0', entity: 'Bell', name: 'Rang', value: 5 }])
    assert.equal(whenActive.status.values['Sound.radius'], 5)
    const query = ['get', 'boosts', '--target', 'Bell.Sound.radius', '--stdin']
    const current = cli([...query, '--at', '1s'], 0, input).value
    assert.deepEqual(current.items, run.inspect().boosts)
    assert.deepEqual(whenActive.status.boosts, current.items)
    const saved = JSON.stringify(run.snapshot())
    const expired = cli(['inspect', 'snapshot', '--stdin', '--at', '1.5s'], 0, saved).value
    run.advanceTo(1.5)
    assert.deepEqual(expired.state, run.inspect())
    assert.equal(expired.state.values['Bell.Sound.radius'], 3)
    assert.deepEqual(expired.state.boosts, [])
    assert.deepEqual(expired.outputs, [])
  } finally {
    run.dispose()
  }
})
