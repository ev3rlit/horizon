import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import {
  compileGame,
  component,
  emit,
  entity,
  event,
  field,
  game,
  increment,
  integerInput,
  payload,
  when,
} from 'everlight-engine/composition'

assert.equal(typeof global.gc, 'function', 'Run node --expose-gc tests/event-buffer-lifetime.mjs')
const gamePlan = compileGame(
  game(
    entity(
      'Store',
      component('stock', 0),
      when(
        event('order', field('n', integerInput(1, 100))),
        increment('stock', payload('n')),
        emit('done'),
      ),
    ),
  ),
)
const queues = []
const weak = []
function open(i) {
  const listener = () => i
  const run = gamePlan.create({ onEmit: listener })
  const input = { n: 3 }
  const first = run.eventBuffer().value
  const second = run.eventBuffer().value
  assert.ok(first.push('order', input, 'Store').ok)
  assert.ok(second.push('order', input).ok)
  assert.ok(first.drain().ok)
  queues.push(first, second)
  if (i % 2 === 0) run.dispose()
  else assert.ok(run.rollback(run.snapshot()).ok)
  weak.push(new WeakRef(run), new WeakRef(input), new WeakRef(listener))
}
for (let i = 0; i < 128; i++) open(i)
for (let i = 0; i < 6; i++) {
  await setImmediate()
  global.gc()
}
const retained = weak.filter((w) => w.deref() !== undefined).length
assert.equal(retained, 0)
for (const q of queues) assert.equal(q.drain().error.code, 'buffer.detached')
console.log(JSON.stringify({ buffers: queues.length, probes: weak.length, retained }))
