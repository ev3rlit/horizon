import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { component, entity, game, ok, ref } from 'everlight-engine/composition'
import { memoryStore } from 'everlight-engine/persistence'
import { asset, chunk, grid, meters, streaming, compileStreaming } from 'everlight-engine/streaming'

assert.equal(typeof global.gc, 'function', 'Run node --expose-gc tests/streaming-lifetime.mjs')
const count = 128
const source = game(entity('Post', component('value', 3)))
const pages = Array.from({ length: count }, (_, i) => chunk('p' + i, i, 0, asset('post')))
const world = compileStreaming(streaming('Trip', grid(meters(1)), pages)).open(memoryStore(), {
  load: () => ok(source),
})
function value(result) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
const listeners = [],
  views = [],
  unsubscribers = []
function connect(id) {
  const view = value(world.get(id))
  const listener = () => id
  listeners.push(new WeakRef(listener))
  views.push(view)
  unsubscribers.push(value(view.subscribe(ref('Post', 'value'), listener)))
}
for (let index = 0; index < count; index++) {
  value(await world.focus(index, 0))
  connect('p' + index)
}
async function retained() {
  for (let i = 0; i < 4; i++) {
    await setImmediate()
    global.gc()
  }
  return listeners.filter((listener) => listener.deref() !== undefined).length
}
const before = await retained()
value(await world.suspend())
const after = await retained()
for (const old of views) assert.equal(old.read(ref('Post', 'value')).error.code, 'stream.stale')
for (const stop of unsubscribers) {
  stop()
  stop()
}
console.log({ visits: count, retainedWhileActive: before, retainedAfterSuspend: after })
assert.equal(before, 1)
assert.equal(after, 0)
