import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { component, compileGame, despawn, entity, game, ref } from 'everlight-engine/composition'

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
