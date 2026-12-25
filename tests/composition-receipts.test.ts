import assert from 'node:assert/strict'
import test from 'node:test'
import {
  game,
  entity,
  component,
  ref,
  when,
  event,
  reject,
  sequence,
  increment,
  emit,
  atomic,
  chance,
  P,
  parallel,
  after,
  seconds,
  compileGame,
  cue,
  fail,
  type Effect,
  type SimulationOptions,
} from '../packages/engine/src/composition'
import { domain, compileDomain, sweep, sphere } from '../packages/engine/src/domains'

const rejectEntry = reject('entry.denied')
const charge = increment('tokens', -1)
const gate = (action: Effect) =>
  game(
    entity(
      'Reader',
      component('tokens', 4),
      when(event('enter'), action),
      when(event('pay'), charge),
      when(event('check'), rejectEntry),
    ),
  )
const tokens = ref('Reader', 'tokens')
for (const [label, action, committed, left] of [
  ['an immediate rejection', rejectEntry, false, 4],
  ['a discarded output', parallel(emit('chime'), rejectEntry), false, 4],
  ['an earlier payment', sequence(charge, rejectEntry), true, 3],
  ['an earlier sound', sequence(emit('chime'), rejectEntry), true, 4],
  [
    'a discarded wait',
    sequence(parallel(after(seconds(1), emit('alert')), fail('timer.invalid')), rejectEntry),
    false,
    4,
  ],
  ['a consumed random choice', chance(P(1), rejectEntry), true, 4],
  ['a cancelled atomic payment', atomic(sequence(charge, emit('chime'), rejectEntry)), false, 4],
  [
    'a committed stage before an inner atomic rollback',
    sequence(charge, atomic(sequence(charge, rejectEntry))),
    true,
    3,
  ],
] as const)
  test('Command commit status survives live, recorded, observed and silent inputs · ' + label, () => {
    const p = compileGame(gate(action))
    for (const input of [false, true])
      for (const observe of [false, true]) {
        const reports: unknown[] = []
        const options: SimulationOptions = observe
          ? { onError: (e) => reports.push(e), onEmit: () => {}, onChange: () => {} }
          : {}
        const run = p.create({ ...options, inputs: input ? [cue(seconds(0.1), 'enter')] : [] })
        const outcome = input ? run.tryAdvanceTo(0.1) : run.trySend('enter')
        assert.ok(!outcome.ok)
        assert.equal(outcome.error.context.committed, committed)
        if (observe) assert.deepEqual(reports, [outcome.error])
        assert.equal(run.read(tokens), left)
        run.send('pay')
        const second = run.trySend('check')
        assert.ok(!second.ok)
        assert.equal(second.error.context.committed, false)
      }
  })

test('A broadcast must account for earlier targets and a wait already scheduled before a later target refused', () => {
  const run = compileGame(
    game(
      entity('Sensor', when(event('enter'), after(seconds(1), emit('wake')))),
      entity('Gate', when(event('enter'), rejectEntry)),
    ),
  ).create()
  const r = run.trySend('enter')
  assert.ok(!r.ok)
  assert.equal(r.error.context.committed, true)
  assert.equal(run.inspect().waiting, 1)
})

test('A missed sweep is a confirmed clean rejection before sending a gameplay command', () => {
  const p = compileDomain(
    domain(
      gate(rejectEntry),
      sphere('Reader', [0, 2, 4], 0.2),
      sweep('probe', 'enter', { from: [0, 0, 0], to: [0, 0, 6] }),
    ),
  )
  const { run, act } = p.create()
  const result = act('probe')
  assert.ok(!result.ok)
  assert.equal(result.error.code, 'physics.miss')
  assert.equal(result.error.context.committed, false)
  assert.equal(run.read(tokens), 4)
})
