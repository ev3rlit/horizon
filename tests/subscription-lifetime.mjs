import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import {
  component,
  compileGame,
  despawn,
  entity,
  game,
  ref,
  timeline,
} from 'everlight-engine/composition'
import { Runtime } from 'everlight-engine/core'

assert.equal(typeof global.gc, 'function', 'Run node --expose-gc tests/subscription-lifetime.mjs')
const plan = compileGame(game(entity('Tree', component('fruit', 1))))
const fruit = ref('Tree', 'fruit')
const keep = []
function connect(operation) {
  const run = plan.create()
  const listener = () => operation
  const stop = run.subscribe(fruit, listener)
  keep.push(stop)
  if (operation === 'rollback') assert.equal(run.rollback(run.snapshot()).ok, true)
  if (operation === 'remove') assert.equal(run.edit(despawn('Tree')).ok, true)
  if (operation === 'dispose') run.dispose()
  if (operation === 'stop') stop()
  return { operation, run: new WeakRef(run), listener: new WeakRef(listener) }
}
const probes = ['rollback', 'remove', 'dispose', 'stop'].map(connect)
function attach(operation, source, subscribe) {
  const listener = () => operation
  const stop = subscribe(listener)
  keep.push(stop)
  if (operation === 'stop') stop()
  probes.push({ operation, run: new WeakRef(source), listener: new WeakRef(listener) })
}
function playback(operation) {
  const world = new Runtime({ dispose() {} }, async () => ({}))
  const track = timeline({ game: plan.ir, bindings: [] }, 0)
  attach(operation, world, (listener) => world.subscribeFrame(listener))
  attach(operation, track, (listener) => track.subscribeOutput(listener))
  attach(operation, track, (listener) => track.subscribeError(listener))
  track.dispose()
  return world.dispose()
}
await playback('stop')
await playback('dispose')
for (let i = 0; i < 4; i++) {
  await setImmediate()
  global.gc()
}
for (const { operation, run, listener } of probes) {
  assert.equal(listener.deref(), undefined, 'retained callback after ' + operation)
  assert.equal(run.deref(), undefined, 'retained simulation after ' + operation)
}
for (const stop of keep) stop()
console.log(
  'PASS released callbacks and simulations after rollback, removal, disposal and manual unsubscribe',
)
