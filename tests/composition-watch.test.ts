import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  above,
  algebra,
  primitive,
  add,
  atomic,
  chance,
  compileGame,
  compileGameResult,
  component,
  cue,
  derive,
  divide,
  emit,
  entity,
  event,
  game,
  guard,
  onError,
  P,
  payload,
  recover,
  ref,
  restoreGame,
  rule,
  seconds,
  sequence,
  set,
  sine,
  wait,
  when,
  type Output,
  type Result,
} from '../packages/engine/src/composition'

function value<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const gate = above(ref('open'), 0)
const make = (...rules: ReturnType<typeof when>[]) =>
  game(
    entity(
      'Latch',
      component('open', 0),
      component('power', 0),
      component('mark', 0),
      derive('wave', sine(seconds(4))),
      derive('reading', add(ref('wave'), ref('power'))),
      when(event('open'), set('open', payload())),
      rules,
    ),
  )
test('An edge samples the current signal only on entry, while its writes may themselves trigger discrete reactions', () => {
  const image = make(
    rule('sample', when(gate, set('mark', ref('reading')), emit('pulse', sine(seconds(4))))),
    when(above(ref('mark'), 0), emit('rise', ref('mark'))),
    when(event('switch'), set('power', payload()), set('open', 1)),
  )
  const plan = value(compileGameResult(image))
  const node = plan.graph.rules.find((r) => r.id === 'Latch#sample')!
  assert.deepEqual(node.reads, ['Latch.reading', '$time', 'Latch.open'])
  assert.deepEqual(node.watches, ['Latch.open'])
  const inputs = [cue(seconds(1), 'switch', 5), cue(seconds(1.5), 'open', 0), cue(seconds(3), 'open')]
  function play(times: number[]) {
    const outputs: Output[] = []
    const run = plan.create({ inputs, onEmit: (o) => outputs.push(o) })
    for (const t of times) run.advanceTo(t)
    const result = { outputs, saved: run.snapshot() }
    run.dispose()
    return result
  }
  const coarse = play([4])
  assert.deepEqual(play(Array.from({ length: 257 }, (_, i) => (4 * i) / 256)), coarse)
  assert.deepEqual(
    coarse.outputs.map((o) => [o.time, o.name, o.value]),
    [
      [1, 'pulse', 1],
      [1, 'rise', 6],
      [3, 'pulse', -1],
    ],
  )
  const restored = restoreGame(coarse.saved)
  assert.equal(restored.read(ref('Latch', 'mark')), 4)
  restored.dispose()
})
test('Only a change to a watched predicate can schedule another rule or make its effects part of a rollback', () => {
  const deferred = when(
    gate,
    sequence(emit('captured', ref('power')), wait(seconds(0.5)), emit('late', ref('power'))),
  )
  const random = when(gate, chance(P(1), emit('value', ref('power'))))
  const safe = when(event('store'), atomic(set('power', payload())))
  const launch = when(event('launch'), atomic(set('open', 1)))
  for (const reaction of [deferred, random]) {
    const plan = value(compileGameResult(make(safe, reaction)))
    const log: Output[] = []
    const run = plan.create({ onEmit: (o) => log.push(o) })
    assert.deepEqual(run.send('store', 5), [])
    assert.equal(run.send('open', 1)[0].value, 5)
    assert.deepEqual(run.send('store', 3), [])
    run.advanceTo(1)
    assert.deepEqual(
      log.map((o) => o.value),
      reaction === deferred ? [5, 3] : [5],
    )
    run.dispose()
    const bad = compileGameResult(make(launch, reaction))
    if (bad.ok) assert.fail()
    assert.equal(bad.error.code, 'atomic.unsupported')
  }
})
test('Failure traversal follows watches, even when the same component also supplies guard or handler data', () => {
  const plan = compileGame(
    make(
      rule('store', when(event('store'), set('power', payload()))),
      rule(
        'check',
        when(event('check'), recover(set('open', 1), onError('math.divideByZero', emit('rejected')))),
      ),
      when(gate, guard(above(ref('open'), 0), emit('inverse', divide(1, ref('power'))))),
    ),
  )
  const store = value(plan.failurePaths('Latch#store')).rules[0]
  assert.ok(!store.unhandled.some((x) => x.code === 'math.divideByZero'))
  const check = value(plan.failurePaths('Latch#check')).rules[0]
  assert.ok(check.handled.some((x) => x.code === 'math.divideByZero'))
  const run = plan.create()
  assert.equal(run.send('check')[0].name, 'rejected')
  assert.equal(run.read(ref('Latch', 'open')), 0)
  run.send('store', 4)
  assert.equal(run.send('check')[0].value, 0.25)
  run.dispose()
})
test('A clock-dependent predicate is refused even if the same read occurs in the effect body', () => {
  for (const wave of [ref('wave'), ref('reading'), sine(seconds(4))]) {
    const result = compileGameResult(make(when(above(wave, 0), emit('bad', wave))))
    if (result.ok) assert.fail()
    assert.equal(result.error.code, 'composition.invalid')
    assert.match(result.error.message ?? '', /연속 신호/)
  }
})

test('Writing a sampled argument never re-evaluates the gate. An actual rise sees the final values exactly once', () => {
  let calls = 0
  const probe = primitive({
    id: 'probe.value',
    version: 1,
    parameters: ['open'],
    options: z.null(),
    bind: () => (v) => {
      calls++
      return v
    },
  })
  const edges = Array.from({ length: 120 }, (_, i) =>
    when(above(probe(null, ref('open')), 0), emit('pulse' + i, ref('power'))),
  )
  const plan = compileGame(make(when(event('store'), set('power', payload())), ...edges), {
    algebra: algebra(probe),
  })
  const run = plan.create()
  calls = 0
  for (let i = 1; i <= 1024; i++) run.send('store', i)
  assert.equal(calls, 0)
  const outputs = run.send('open', 1)
  assert.equal(calls, 120)
  assert.equal(outputs.length, 120)
  assert.ok(outputs.every((o) => o.value === 1024))
  run.dispose()
})
