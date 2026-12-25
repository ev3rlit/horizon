import test from 'node:test'
import assert from 'node:assert/strict'
import {
  add,
  asIssue,
  at,
  atomic,
  component,
  cue,
  derive,
  divide,
  emit,
  entity,
  event,
  fail,
  game,
  increment,
  onError,
  recover,
  ref,
  reject,
  replayFrames,
  seconds,
  sequence,
  sine,
  timeline,
  wait,
  when,
  type EngineIssue,
  type ErrorHandling,
  type Result,
  type Score,
} from '../packages/engine/src/composition'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function error<T>(r: Result<T>, code: string) {
  if (r.ok) assert.fail('Expected ' + code)
  assert.equal(r.error.code, code)
  return r.error
}

const total = ref('Harbor', 'loads')
const score: Score = {
  game: game(
    entity(
      'Harbor',
      component('loads', 0),
      when(event('closed'), reject('pier.closed')),
      when(event('storm'), recover(reject('sea.storm'), onError('sea.storm', emit('warning')))),
      when(event('unload'), increment('loads', 1), emit('receipt')),
      when(event('book'), sequence(wait(seconds(0.5)), increment('loads', 2), fail('book.failed'))),
      when(
        at(seconds(0.5)),
        atomic(sequence(increment('loads', 30), emit('discarded'), fail('berth.failed'))),
      ),
      when(at(seconds(0.5)), increment('loads', 4), emit('bell')),
    ),
  ),
  bindings: [],
  inputs: [
    cue(seconds(0), 'closed'),
    cue(seconds(0), 'unload'),
    cue(seconds(0), 'book'),
    cue(seconds(1), 'storm'),
    cue(seconds(1), 'closed'),
    cue(seconds(1), 'unload'),
  ],
}

test('Authored refusals at zero, other inputs and failed timers or continuations leave the same state and issues as headless replay', () => {
  const reference = [...replayFrames(score.game, { inputs: score.inputs, through: 1 })]
  const player = timeline(score, 2)
  const outputs: string[] = []
  const errors: { error: EngineIssue; handling: ErrorHandling }[] = []
  const off = player.subscribeError((error, handling) => errors.push({ error, handling }))
  const stop = player.subscribeOutput((output) => outputs.push(output.name))
  assert.equal(player.read(0, total), 1)
  assert.equal(player.inspect(0).diagnostics.entries[0].error.code, 'pier.closed')
  assert.equal(value(player.tryPlayTo(1)), 1)
  const state = player.inspect(1)
  assert.equal(state.values['Harbor.loads'], 8)
  assert.deepEqual(state.values, reference.at(-1)!.state.values)
  assert.deepEqual(
    state.diagnostics.entries.map((x) => x.error),
    reference.flatMap((row) => row.diagnostics),
  )
  assert.deepEqual(
    state.diagnostics.entries.map((x) => x.tick),
    [0, 500000, 500000, 1000000, 1000000],
  )
  assert.deepEqual(
    errors.map((x) => [x.error.code, x.handling]),
    [
      ['berth.failed', 'unhandled'],
      ['book.failed', 'unhandled'],
      ['sea.storm', 'handled'],
      ['pier.closed', 'unhandled'],
    ],
  )
  assert.deepEqual(outputs, ['bell', 'warning', 'receipt'])
  assert.ok(Object.isFrozen(state.diagnostics.entries[0].error))
  assert.deepEqual(JSON.parse(JSON.stringify(state.diagnostics)), state.diagnostics)
  player.playTo(1)
  assert.equal(player.read(0, total), 1)
  assert.equal(player.inspect(0).diagnostics.total, 1)
  assert.equal(player.read(1, total), 8)
  assert.deepEqual(player.inspect(1).diagnostics, state.diagnostics)
  assert.equal(outputs.length, 3)
  assert.equal(errors.length, 4)
  player.restart()
  assert.equal(player.inspect(0).diagnostics.total, 1)
  player.playTo(1)
  assert.equal(errors.length, 8)
  assert.equal(outputs.length, 6)
  off()
  stop()
  player.dispose()
  error(player.tryPlayTo(1), 'timeline.disposed')
  assert.throws(
    () => player.subscribeError(() => {}),
    (e) => asIssue(e).code === 'timeline.disposed',
  )
})

test('Live rejections are observable without an output receiver. Scrubs reconstruct history without replaying a notification', () => {
  const player = timeline({ ...score, inputs: [cue(seconds(1), 'closed')] }, 1)
  const seen: string[] = []
  const off = player.subscribeError((e, kind) => seen.push(kind + '.' + e.code))
  const live = error(player.trySend(0.1, 'closed'), 'pier.closed')
  assert.equal(live.kind, 'rejection')
  player.playTo(1)
  assert.deepEqual(seen, ['unhandled.pier.closed', 'unhandled.berth.failed', 'unhandled.pier.closed'])
  assert.equal(player.inspect(0).diagnostics.total, 0)
  assert.equal(player.inspect(1).diagnostics.total, 3)
  assert.equal(seen.length, 3)
  off()
  off()
  player.restart()
  assert.equal(player.inspect(1).diagnostics.total, 2)
  assert.equal(player.recording().length, 1)
  player.dispose()
})

test('Error listeners are isolated. A device fault preserves its cause, does not retry an action, and never consumes the next input', () => {
  const player = timeline(
    { ...score, inputs: [cue(seconds(0.1), 'closed'), cue(seconds(0.1), 'unload')] },
    0,
  )
  let count = 0
  const first = player.subscribeError(() => {
    throw Error('device gone')
  })
  player.subscribeError((e) => {
    assert.equal(e.code, 'pier.closed')
    error(player.trySend(0.1, 'unload'), 'timeline.reentrant')
    error(player.tryPlayTo(0), 'timeline.reentrant')
    count++
  })
  const delivery = error(player.tryPlayTo(0.1), 'delivery.failed')
  assert.equal(delivery.phase, 'effect')
  assert.equal(delivery.context.committed, true)
  assert.equal(delivery.cause?.cause?.code, 'pier.closed')
  first()
  assert.equal(count, 1)
  value(player.tryPlayTo(0.1))
  assert.equal(player.read(0.1, total), 1)
  assert.equal(player.inspect(0.1).diagnostics.total, 1)
  assert.equal(player.recording().length, 2)
  assert.equal(count, 1)
  player.dispose()
})

test('A clock sample that cannot progress returns its original failure without a retry', () => {
  const player = timeline(
    {
      game: game(entity('Clock', derive('signal', divide(1, add(-1, sine(seconds(4))))))),
      bindings: [],
    },
    0,
  )
  let calls = 0
  player.subscribeError(() => calls++)
  const problem = error(player.tryPlayTo(1), 'math.divideByZero')
  assert.equal(problem.context.source, 'clock')
  assert.equal(problem.context.consumed, false)
  assert.equal(calls, 1)
  assert.equal(player.read(0, ref('Clock', 'signal')), -1)
  value(player.tryPlayTo(2))
  assert.equal(calls, 1)
  player.dispose()
})

test('The recent error page is bounded, immutable, and reset when seeking backward', () => {
  const inputs = Array.from({ length: 405 }, (_, i) => cue(seconds(i / 1000), 'closed'))
  const player = timeline({ ...score, inputs }, 0)
  value(player.tryPlayTo(0.4))
  const page = player.inspect(0.4).diagnostics
  assert.equal(page.total, 401)
  assert.equal(page.omitted, 201)
  assert.equal(page.entries.length, 200)
  assert.equal(page.entries[0].tick, 201000)
  assert.equal(page.entries.at(-1)!.tick, 400000)
  assert.ok(Object.isFrozen(page.entries))
  player.playTo(0.404)
  assert.equal(player.inspect(0.404).diagnostics.entries[0].tick, 205000)
  assert.equal(page.entries[0].tick, 201000)
  assert.equal(player.inspect(0).diagnostics.total, 1)
  player.dispose()
})

test('Forward play delivers authored and previously captured live work in order. Paused seeks stay silent', () => {
  const player = timeline(
    { ...score, inputs: [cue(seconds(0.1), 'unload'), cue(seconds(0.2), 'closed')] },
    2,
  )
  const receipts: string[] = []
  player.subscribeError((e) => receipts.push(e.code))
  player.subscribeOutput((o) => receipts.push(o.name))
  value(player.trySend(0.3, 'unload'))
  error(player.trySend(0.4, 'closed'), 'pier.closed')
  assert.deepEqual(receipts, ['receipt', 'pier.closed'])
  receipts.length = 0
  assert.equal(player.read(0, total), 0)
  assert.equal(player.read(0.4, total), 2)
  assert.equal(player.read(0, total), 0)
  assert.equal(receipts.length, 0)
  value(player.tryPlayTo(0.4))
  assert.deepEqual(receipts, ['receipt', 'pier.closed', 'receipt', 'pier.closed'])
  assert.equal(player.read(0.4, total), 2)
  assert.equal(player.recording().length, 4)
  player.dispose()
})

test('A bad time cannot read a coercion hook, rewind, or play a recorded input', () => {
  const player = timeline({ ...score, inputs: [] }, 2)
  value(player.trySend(0.25, 'unload'))
  player.read(0.1, total)
  let reads = 0,
    deliveries = 0
  player.subscribeOutput(() => deliveries++)
  for (const t of [
    -1,
    NaN,
    Infinity,
    Number.MAX_SAFE_INTEGER / 1e6,
    {
      valueOf() {
        reads++
        return 1
      },
    } as never,
  ]) {
    const failure = error(player.tryPlayTo(t), 'runtime.time')
    assert.equal(failure.context.currentTick, 100000)
    assert.equal(failure.context.committed, false)
    error(player.trySend(t, 'unload'), 'runtime.time')
    assert.equal(player.recording().length, 1)
  }
  assert.equal(reads, 0)
  assert.equal(deliveries, 0)
  assert.equal(player.read(0.1, total), 0)
  value(player.tryPlayTo(0.25))
  assert.equal(deliveries, 1)
  player.dispose()
})

test('Subscriptions removed and added during dispatch only see subsequent diagnostics, including after a stale unsubscribe', () => {
  const player = timeline({ ...score, inputs: [] }, 2)
  const called: string[] = []
  const second = () => called.push('second')
  let stale = () => {}
  const first = player.subscribeError(() => {
    called.push('first')
    stale()
    player.subscribeError(second)
  })
  stale = player.subscribeError(second)
  error(player.trySend(0, 'closed'), 'pier.closed')
  assert.deepEqual(called, ['first'])
  first()
  stale()
  error(player.trySend(0, 'closed'), 'pier.closed')
  assert.deepEqual(called, ['first', 'second'])
  player.dispose()
})
