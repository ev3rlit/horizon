import assert from 'node:assert/strict'
import test from 'node:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  boost,
  deadline,
  decreased,
  entity,
  compileGame,
  component,
  emit,
  event,
  game,
  increment,
  ref,
  related,
  relation,
  rule,
  seconds,
  when,
  type Output,
} from '../../../src/engine/composition/index.js'
import { opening } from './model-session.js'

const local = ['Health', '--path', '["pool","current"]']
const via = [...local, '--via', 'ally']
const now = ref('Health', ['pool', 'current'])
const friend = related('ally', 'Health', 'pool', 'current')

test('rules observe one nested field on the current entity or on a related owner without losing path tokens', async (t) => {
  const { dir, run } = await opening(t)
  const read = async (...argv: string[]) => (await run(['create', ...argv])).value
  const current = await read('formula', 'ref', ...local)
  const ally = await read('formula', 'ref', ...via)
  assert.deepEqual(current, now)
  assert.deepEqual(ally, friend)
  assert.deepEqual(
    await read('formula', 'ref', 'Mage.Health.pool.current'),
    ref('Mage', 'Health', 'pool', 'current'),
  )
  const hit = await read('effect', 'increment', ...local, '--value', '-20')
  const heal = await read('effect', 'increment', ...via, '--value', '3')
  assert.deepEqual(hit, increment(now, -20))
  assert.deepEqual(heal, increment(friend, 3))
  const trigger = await read('trigger', 'changed', ...local, '--direction', 'decrease')
  assert.deepEqual(trigger, decreased(now))
  assert.deepEqual(await read('trigger', 'deadline', ...via), deadline(friend))
  assert.deepEqual(
    await read('boost', ...via, '--duration', '1s', '--value', '5'),
    boost(friend, 5, seconds(1)),
  )
  const Health = component('Health', {
    type: 'struct',
    fields: {
      pool: {
        type: 'struct',
        fields: { current: { type: 'number', default: 80 }, maximum: { type: 'number', default: 100 } },
      },
    },
  })
  const stage = game(
    entity(
      'Mage',
      Health,
      relation('ally', 'Pilot'),
      when(event('hit'), hit, heal),
      rule('Notice', when(trigger, emit('Remaining', current), emit('Other', ally))),
    ),
    entity('Pilot', Health),
  )
  const inputs = [{ at: 0.5, event: 'hit', entity: 'Mage', value: 0 }]
  await writeFile(join(dir, 'inputs.json'), JSON.stringify(inputs))
  const played = (
    await run(['replay', 'game', '--stdin', '--replay', 'inputs.json', '--at', '1s'], 0, stage)
  ).value
  const delivered: Output[] = []
  const sim = compileGame(stage).create({ seed: 0, inputs, onEmit: (e) => delivered.push(e) })
  sim.advanceTo(1)
  assert.deepEqual(played.state, sim.inspect())
  assert.deepEqual(played.outputs, delivered)
  assert.deepEqual(
    delivered.map((x) => [x.name, x.value]),
    [
      ['Remaining', 60],
      ['Other', 83],
    ],
  )
  assert.equal(played.state.values['Mage.Health.pool.maximum'], 100)
  const watches = (await run(['explain', 'rule', 'Mage#Notice', '--stdin'], 0, stage)).value.watches
  assert.deepEqual(watches, ['Mage.Health.pool.current'])
})

test('a field path has the engine depth and token limits and applies only to component operands', async (t) => {
  const { run } = await opening(t)
  for (const path of [[], [''], ['a.b'], [0], Array(33).fill('x')]) {
    const failure = await run(['create', 'formula', 'ref', 'Health', '--path', JSON.stringify(path)], 1)
    assert.equal(failure.error.code, 'schema.invalid')
    assert.deepEqual(failure.error.path.slice(0, 2), ['arguments', 'path'])
  }
  const full = Array(32).fill('x')
  assert.deepEqual(
    (await run(['create', 'formula', 'ref', 'Health', '--path', JSON.stringify(full)])).value,
    ref('Health', full),
  )
  for (const argv of [
    ['formula', 'payload', 'value'],
    ['formula', 'ref', 'Mage.Health.current'],
    ['effect', 'wait', '1s'],
    ['effect', 'emit', 'output', '--value', '1'],
    ['trigger', 'event', 'hit'],
    ['trigger', 'every', '1s'],
  ]) {
    const failure = await run(['create', ...argv, '--path', '["other"]'], 1)
    assert.equal(failure.error.code, 'input.conflict')
  }
})
