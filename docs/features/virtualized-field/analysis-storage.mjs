// Fault injection into an in-memory store only. One stream session, two independently saved chunks.
import assert from 'node:assert/strict'
import * as composition from 'everlight-engine/composition'
import * as streaming from 'everlight-engine/streaming'
import * as persistence from 'everlight-engine/persistence'
function take(r) {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}
const pile = (grams, delta) =>
  composition.game(
    composition.entity(
      'Pile',
      composition.component('grams', grams),
      composition.when(composition.event('move'), composition.increment('grams', delta)),
    ),
  )
const ref = composition.ref('Pile', 'grams')
async function check(first) {
  const order = first === 'source' ? ['source', 'target'] : ['target', 'source']
  const cells = {
    source: streaming.chunk('source', 0, 0, pile(1000, -100)),
    target: streaming.chunk('target', 1, 0, pile(0, 100)),
  }
  const plan = streaming.compileStreaming(
    streaming.streaming(
      'Sand',
      streaming.grid(streaming.meters(10), 1),
      ...order.map((id) => cells[id]),
    ),
  )
  const backing = persistence.memoryStore()
  let failSecond = false
  const store = {
    read: backing.read,
    write: (key, expected, text) => {
      if (failSecond && key.endsWith('/' + order[1]))
        return composition.err(composition.issue('disk.full', { phase: 'effect' }))
      return backing.write(key, expected, text)
    },
  }
  const live = plan.open(store)
  const read = (w) => ['source', 'target'].map((id) => take(take(w.get(id)).read(ref)))
  const cold = async () => {
    const other = plan.open(backing)
    take(await other.focus(0, 0))
    const values = read(other)
    take(other.discard())
    return values
  }
  take(await live.focus(0, 0))
  take(await live.suspend())
  take(await live.focus(0, 0))
  assert.deepEqual(read(live), [1000, 0])
  for (const id of ['source', 'target']) take(take(live.get(id)).send('move'))
  assert.deepEqual(read(live), [900, 100])
  failSecond = true
  const stopped = await live.suspend()
  assert.equal(stopped.ok, false)
  assert.equal(stopped.error.code, 'disk.full')
  assert.deepEqual(stopped.error.context.saved, [first])
  const beforeRetry = await cold()
  assert.deepEqual(beforeRetry, first === 'source' ? [900, 0] : [1000, 100])
  assert.deepEqual(read(live), [900, 100])
  failSecond = false
  take(await live.suspend())
  const afterRetry = await cold()
  assert.deepEqual(afterRetry, [900, 100])
  return { first, beforeRetry, afterRetry }
}
for (const id of ['source', 'target']) console.log(await check(id))
