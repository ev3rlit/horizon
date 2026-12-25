import assert from 'node:assert/strict'
import test from 'node:test'
import {
  after,
  at,
  chance,
  compareReplays,
  component,
  cue,
  emit,
  entity,
  event,
  every,
  game,
  increment,
  P,
  payload,
  ref,
  reject,
  onError,
  recover,
  replayFrames,
  seconds,
  sequence,
  verifyReplay,
  when,
  compileGame,
} from '../packages/engine/src/composition'

const script = (amount = 1) =>
  game(
    entity(
      'Relay',
      component('n', 0),
      when(at(seconds(0)), emit('boot')),
      when(event('offline'), reject('relay.offline')),
      when(event('retry'), recover(reject('relay.busy'), onError('relay.busy', emit('queued')))),
      when(
        event('pulse'),
        sequence(increment('n', payload()), emit('pulse', ref('n')), after(seconds(0.25), emit('done'))),
      ),
      when(every(seconds(1)), chance(P(1), increment('n', amount))),
    ),
  )
const inputs = [
  cue(seconds(0), 'offline'),
  cue(seconds(0), 'pulse', 1),
  cue(seconds(0.2), 'retry'),
  cue(seconds(1), 'pulse', 10),
]
const recording = { seed: 143, inputs, through: 2 }
test('Two independent replay streams compare at each scheduled tick including failures at zero', () => {
  const a = [...replayFrames(script(), recording)]
  const b = [...replayFrames(JSON.parse(JSON.stringify(script())), recording)]
  assert.deepEqual(a, b)
  assert.deepEqual(
    a.map((f) => f.tick),
    [0, 0, 200000, 250000, 1000000, 1250000, 2000000],
  )
  assert.equal(a[0].error?.code, 'relay.offline')
  assert.deepEqual(
    a[2].diagnostics.map((d) => d.code),
    ['relay.busy'],
  )
  assert.deepEqual(
    a.flatMap((f) => f.outputs.map((e) => e.name)),
    ['boot', 'pulse', 'queued', 'done', 'pulse', 'done'],
  )
  assert.equal(a.at(-1)?.state.values['Relay.n'], 13)
  assert.deepEqual(compareReplays(a, b), verifyReplay(script(), recording))
  const result = verifyReplay(script(), recording)
  if (!result.ok) assert.fail()
  assert.equal(result.value.frames, 7)
  assert.equal(result.value.errors, 2)
  assert.equal(result.value.outputs, 6)
})
test('Replay reports the first wrong microsecond, field and value, including event order and missing tails', () => {
  const a = [...replayFrames(script(), recording)]
  const b = [...replayFrames(script(2), recording)]
  const changed = compareReplays(a, b)
  if (changed.ok) assert.fail()
  assert.equal(changed.error.code, 'replay.diverged')
  assert.deepEqual(changed.error.path, ['frames', 4, 'state', 'values', 'Relay.n'])
  assert.equal(changed.error.context.tick, 1000000)
  assert.equal(changed.error.context.expected, 12)
  assert.equal(changed.error.context.actual, 13)
  const c = structuredClone(a)
  c[2].outputs[0].name = 'wrong'
  const event = compareReplays(a, c)
  if (event.ok) assert.fail()
  assert.deepEqual(event.error.path, ['frames', 2, 'outputs', 0, 'name'])
  assert.equal(compareReplays(a, a.slice(0, -1)).ok, false)
  assert.equal(compareReplays(a.slice(1), a).ok, false)
})
test('The optional sample grid includes pending work and the exact end once and disposes the suspended reader', () => {
  const frames = [...replayFrames(script(), { seed: 1, through: 0.73, step: 0.25 })]
  assert.deepEqual(
    frames.map((f) => f.tick),
    [0, 250000, 500000, 730000],
  )
  assert.equal(verifyReplay(script(), { seed: 1, through: 50, step: 0 }).ok, false)
  const result = verifyReplay(script(), { seed: 1, through: 5, inputs: [cue(seconds(1), 'unknown')] })
  assert.equal(result.ok, false)
  const run = compileGame(script()).prepare({ inputs })
  assert.equal(run.tryAdvanceTo(0).ok, false)
  const checkpoint = run.snapshot()
  assert.equal(checkpoint.cursor, 1)
  const resumed = compileGame(script()).restore(checkpoint)
  resumed.advanceTo(2)
  assert.equal(resumed.read(ref('Relay', 'n')), 13)
})
