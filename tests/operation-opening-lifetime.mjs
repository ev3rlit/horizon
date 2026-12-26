import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { z } from 'zod'
import { rows } from 'everlight-engine/composition'
import { collection, compile, field, inputs } from 'everlight-engine/operation'

assert.equal(typeof global.gc, 'function', 'Run node --expose-gc tests/operation-opening-lifetime.mjs')
const schemas = { fleet: z.array(z.object({ id: z.number(), hp: z.number() })) }
const { fleet } = inputs(schemas)
const plan = compile(collection.sum(fleet, field('hp')), { inputs: schemas }).value
const count = 256
const table = rows.track(Array.from({ length: count }, (_, id) => ({ id, hp: id + 1 })))
const refs = Array.from({ length: count }, (_, id) => new WeakRef(table.get(id)))
const open = () => plan.open({ inputs: { fleet: table } }).value
const first = open()
const second = open()
assert.equal(first.mode.kind, 'incremental')
assert.equal(second.read(), (count * (count + 1)) / 2)

async function retained() {
  for (let i = 0; i < 4; i++) {
    await setImmediate()
    global.gc()
  }
  return refs.filter((row) => row.deref() !== undefined).length
}

assert.equal(await retained(), count)
table.commit(Array.from({ length: count }, (_, remove) => ({ remove })))
// Leave both sessions, both release handles and the source alive. A retained
// initial replay would still point at every removed VersionedRow.
assert.equal(await retained(), 0)
assert.equal(first.read(), 0)
assert.equal(second.read(), 0)
first.dispose()
table.commit([{ insert: { id: 1, hp: 4 } }])
assert.equal(second.read(), 4)
table.dispose()
console.log({ removedRows: count, retainedWhileOpen: 0 })
