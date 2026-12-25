import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { compileGame, game, records, rows as r } from '../../packages/engine/src/composition/index.js'
import {
  AbilityRuntime,
  attributeSet,
  gameplay,
  gameplayPorts,
  spells as s,
} from '../../packages/engine/src/gameplay/index.js'

test('bound records quote a real grant, spend once, and observe its expiration across a restored clock', () => {
  const api = AbilityRuntime.processor()
  const jobs = r.rules(records('Orders', 1, z.strictObject({ count: z.int() })), gameplayPorts(api))
  const wait = s.effect('Heat', s.duration(s.seconds(1)), s.grantTag('Busy'))
  const weld = s.ability('Weld', s.commit('Start', s.pay(s.cost('Fuel', 2)), { cooldown: wait }))
  const content = gameplay(
    s.install(
      {
        definitions: [attributeSet('Tank', { id: 'Fuel', base: 3, min: 0 })],
        actors: [{ id: 'Press', attributes: ['Tank'], grants: [weld.id] }],
      },
      weld,
    ),
  )
  const source = jobs.declare(
    { count: 0 },
    {
      data: {},
      views: { quote: r.op('activation', 'Press', 0, null), lock: r.op('cooldown', 'Press', 'Weld') },
      guards: { work: r.get(r.view('quote'), 'allowed') },
      commands: { work: [r.invoke('activate', 'Press', 'Weld', null, null)] },
      clock: {
        interval: 1000000,
        active: true,
        before: [r.set('count', r.op('length', r.view('lock')))],
        after: [r.emit('Locks', r.view('lock'))],
      },
    },
  )
  const plan = compileGame(game(content, source), { processors: [api, jobs] })
  const run = plan.create(),
    m = run.processor(jobs)
  const fresh = run.snapshot()
  assert.deepEqual((m.read('quote') as { payment: { base: object } }).payment.base, { Fuel: 2 })
  assert.deepEqual(run.snapshot(), fresh)
  assert.ok(m.command('work'))
  const paid = run.snapshot()
  assert.ok(!m.command('work'))
  assert.deepEqual(run.snapshot(), paid)
  assert.equal(run.processor(api).actor('Press').read('Fuel'), 1)
  const copy = plan.restore(paid)
  for (const current of [run, copy]) {
    current.advanceTo(1)
    const state = current.processor(jobs)
    assert.equal(state.state.count, 1)
    assert.deepEqual(state.events, [[]])
    current.dispose()
  }
})
