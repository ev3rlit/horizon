import assert from 'node:assert/strict'
import {
  add,
  after,
  atomic,
  batch,
  chance,
  component,
  compileGame,
  derive,
  emit,
  entity,
  event,
  field,
  game,
  increment,
  integerInput,
  message,
  multiply,
  numberInput,
  onError,
  P,
  parallel,
  payload,
  recover,
  ref,
  reject,
  seconds,
  sequence,
  set,
  when,
} from 'everlight-engine/composition'

// A simple FIFO of messages and direct sends is the reference for a second
// run with ring wrap, mixed broadcasts and bounded, resumable delivery.
const quantity = field('quantity', integerInput(0, 8)),
  price = field('usd', numberInput(0, 100))
const eventLog = (seed, log) => ({
  seed,
  onEmit: (x) => log.push({ output: x }),
  onChange: (x) => log.push(x),
  onDecision: (x) => log.push(x),
  onError: (x) => log.push(x),
})
const ir = game(
  ['Dock', 'Market', 'Train'].map((id, i) =>
    entity(
      id,
      component('balance', i),
      component('cargo', 0),
      derive('total', add(ref('balance'), ref('cargo'))),
      when(event('sign'), set('balance', payload())),
      when(
        event('order', i % 2 ? [quantity, price] : [price, quantity]),
        sequence(
          increment('balance', multiply(payload(price), payload(quantity))),
          chance(P(0.35), emit('alert', payload(price))),
          parallel(
            after(seconds(0.2), increment('cargo', payload(quantity))),
            after(seconds(0.1), emit('due', payload(price))),
          ),
        ),
      ),
      when(
        event('partial'),
        sequence(increment('balance', 2), emit('fee', payload()), reject('unpaid')),
      ),
      when(
        event('fully'),
        atomic(sequence(increment('balance', 2), emit('fee', payload()), reject('busy'))),
      ),
      when(event('recover'), recover(reject('late'), onError('late', increment('cargo', payload())))),
    ),
  ),
)
const plan = compileGame(ir)
let s = 117419
const draw = (n) => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) >>> 7) % n
const get = (r) => {
  if (r.ok) return r.value
  assert.fail(JSON.stringify(r.error))
}
const runs = 64
let commands = 0,
  drains = 0,
  checks = 0,
  issues = 0,
  deferred = 0
for (let seed = 0; seed < runs; seed++) {
  const bufferedLog = [],
    directLog = []
  const buffered = plan.create(eventLog(seed, bufferedLog)),
    direct = plan.create(eventLog(seed, directLog))
  const capacity = 1 + draw(99),
    queue = get(buffered.eventBuffer(capacity)),
    pending = []
  for (let step = 0; step < 32; step++) {
    const n = draw(capacity - pending.length + 1),
      items = []
    for (let i = 0; i < n; i++) {
      const tag = ['order', 'order', 'order', 'partial', 'fully', 'recover', 'sign'][draw(7)]
      items.push(
        message(
          tag,
          tag === 'order' ? { quantity: draw(9), usd: draw(97) / 4 } : draw(40),
          [undefined, 'Dock', 'Market', 'Train'][draw(4)],
        ),
      )
    }
    if (draw(2)) get(queue.append(batch(items)))
    else for (const e of items) get(queue.push(e.event, e.value, e.entity))
    pending.push(...items)
    assert.deepEqual(get(queue.pending()), batch(pending))
    const maxItems = draw(capacity) + 1,
      onError = draw(2) ? 'stop' : 'continue'
    const result = get(queue.drain({ maxItems, onError }))
    const expected = []
    while (pending.length && expected.length < maxItems) {
      const e = pending.shift()
      const start = directLog.length
      const res = direct.trySend(e.event, e.value, e.entity)
      const outputs = directLog.slice(start).flatMap((item) => (item.output ? [item.output] : []))
      expected.push({
        event: e.event,
        ...(e.entity && { entity: e.entity }),
        outputs,
        ...(!res.ok && { error: res.error }),
      })
      commands++
      if (!res.ok) {
        issues++
        if (onError === 'stop') break
      }
    }
    assert.deepEqual(result, { items: expected, remaining: pending.length })
    drains++
    const at = step * 0.1
    buffered.advanceTo(at)
    direct.advanceTo(at)
    assert.deepEqual(bufferedLog, directLog)
    bufferedLog.length = directLog.length = 0
    const saved = buffered.snapshot()
    assert.deepEqual(saved, direct.snapshot())
    deferred += saved.flow.waits.length
    checks++
  }
  buffered.dispose()
  direct.dispose()
}
console.log({ runs, commands, drains, checks, issues, deferred })
