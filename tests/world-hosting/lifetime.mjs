// node --expose-gc --import tsx tests/world-hosting/lifetime.mjs
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import * as engine from '../../packages/engine/src/public.ts'
import { compileShop, seed, take } from './fixture.mjs'
const { hosting, runtime } = engine
const { declaration, plan } = compileShop(engine)

assert.equal(typeof global.gc, 'function', 'Run with --expose-gc')
const rounds = 12
const keep = []
const probes = []

function observe(owned, retained) {
  const opened = owned ? take(plan.open('shop', 'store', { seed })) : undefined
  const session = opened?.session ?? runtime.run(declaration)
  const live = runtime.host(session)
  const [handle] = live.list()
  const room = opened?.room ?? take(plan.attach('shop', 'store', session, handle))
  const connection = take(room.watch('window', 'Ada'))
  const view = hosting.spectatorView(connection)
  const frame = take(connection.poll())
  take(view.accept(frame))
  const refs = { session, live, handle, frame, sample: frame.packet.fields[0] }
  probes.push({
    owned,
    retained,
    refs: Object.entries(refs).map(([key, value]) => [key, new WeakRef(value)]),
  })
  // Keep a capability a caller could reasonably retain beyond close. The
  // control deliberately keeps the actual source so a broken probe fails.
  const external = ['hostClose', 'stopClose', 'disposeClose', 'resetClose'].includes(retained)
  keep.push(external ? room : { room, close: room.close, connection, view, control: live }[retained])
  if (external) {
    // The host retires a generation or closes first. Retaining the stale
    // room without calling room.close must not keep the old source alive.
    if (retained === 'stopClose') live.stop(handle)
    if (retained === 'disposeClose') live.dispose(handle)
    if (retained === 'resetClose') live.reset(handle)
    runtime.close(session)
    assert.equal(room.count(), 0)
    assert.equal(view.after, undefined)
    return
  }
  connection.close()
  take(room.close())
  take(room.close())
  assert.equal(room.count(), 0)
  assert.equal(view.after, undefined)
  if (!owned) {
    live.step(handle)
    runtime.close(session)
  }
}

for (let i = 0; i < rounds; i++)
  for (const owned of [false, true]) {
    for (const name of [
      'control',
      'room',
      'close',
      'connection',
      'view',
      'hostClose',
      'stopClose',
      'disposeClose',
      'resetClose',
    ])
      observe(owned, name)
  }
for (let i = 0; i < 6; i++) {
  await setImmediate()
  global.gc()
}
const rows = {}
let failures = 0
for (const { owned, retained, refs } of probes) {
  const name = (owned ? 'owned.' : 'borrowed.') + retained
  const counts = (rows[name] ??= {})
  for (const [key, ref] of refs) {
    const present = ref.deref() !== undefined
    counts[key] = (counts[key] ?? 0) + Number(present)
    if (present !== (retained === 'control' && key === 'live')) failures++
  }
}
assert.equal(keep.length, probes.length)
console.log(JSON.stringify({ rounds, rows, failures }))
if (failures) process.exitCode = 1
