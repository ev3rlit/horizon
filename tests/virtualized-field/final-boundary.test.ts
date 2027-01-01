import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as field from 'everlight-engine/field'
import * as persistence from 'everlight-engine/persistence'
import { advance, data, event, fails, scope, setup, take } from './transfer-fixture.js'

const rates = (generation: number) =>
  setup(
    { ...scope, generation },
    (_s, j) => [
      event({
        scope: j.ticket.scope,
        sequence: data.rates.atUs.indexOf(j.ticket.at) + 1,
        toUs: j.ticket.at,
        amount: 1,
      }),
    ],
    60,
    10,
  )
const slot = { key: 'world', plan: 'rates' }
const inventory = {
  id: 'inventory',
  format: 'field.inventory.v1',
  prepare: (value: unknown) => ({ value }),
}

test('05 A2.4/A2.6 inventory belongs to one committed world even when revision and contents match', async (t) => {
  const source = rates(1),
    a = source.open(),
    b = source.open()
  t.after(() => {
    a.dispose()
    b.dispose()
  })
  const store = persistence.memoryStore()
  const old = source.linked.contributors(a)
  for (const world of [a, b]) advance(world, 1, 50000)
  assert.equal(a.read().state.revision, 0)
  assert.equal(a.read().state.pending.length, 3)
  assert.deepEqual(a.read(), b.read())
  const options = { ...slot, store, expected: 0, cursor: 3, seed: 42 }
  for (const contributors of [old, source.linked.contributors(b)]) {
    const r = await field.checkpoint(a, { ...options, contributors })
    fails(r, 'execution.bundle.revision')
    if (!r.ok) assert.deepEqual(r.error.path, ['inventory'])
    assert.equal(take(await store.read(slot.key)), null)
  }
  const contributors = source.linked.contributors(a).map((c) => ({ ...c }))
  assert.equal(take(await field.checkpoint(a, { ...options, contributors })), 1)
  const fresh = take(await field.recover({ ...slot, store, ...rates(2), participants: [inventory] }))
  t.after(() => fresh.world.dispose())
  assert.deepEqual(fresh.participants.inventory, fresh.world.read().state)
  assert.equal(fresh.world.read().state.pending.length, 3)
})

test('05 A2.6 refuse a real pre-fix mixed checkpoint before the receiver transforms it', async () => {
  const entry = JSON.parse(
    readFileSync('docs/features/virtualized-field/evidence/05/mixed-before.json', 'utf8'),
  )
  const docs = JSON.parse(entry.text).members
  const member = (id: string) => JSON.parse(docs.find((m: { id: string }) => m.id === id).data)
  assert.equal(member('world').state.pending.length, 3)
  assert.equal(member('inventory').pending.length, 0)
  const store = persistence.memoryStore()
  assert.equal(take(await store.write(slot.key, 0, entry.text)), entry.revision)
  let prepared = 0
  const result = await field.recover({
    ...slot,
    store,
    ...rates(2),
    participants: [
      {
        ...inventory,
        prepare(value: unknown) {
          prepared++
          return { value }
        },
      },
    ],
  })
  fails(result, 'execution.bundle.restore')
  if (!result.ok) assert.deepEqual(result.error.path, ['inventory'])
  assert.equal(prepared, 0)
  assert.deepEqual(take(await store.read(slot.key)), entry)
})

test('05 A2.6 reject a world advance inside participant capture before any store write', async (t) => {
  const w = rates(1).open()
  t.after(() => w.dispose())
  const store = persistence.memoryStore()
  const result = await field.checkpoint(w, {
    ...slot,
    store,
    expected: 0,
    cursor: 0,
    seed: 42,
    contributors: [
      {
        id: 'history',
        format: 'history@1',
        read() {
          advance(w, 1, 50000)
          return { revision: 0, value: [] }
        },
      },
    ],
  })
  fails(result, 'field.checkpoint')
  assert.equal(take(await store.read(slot.key)), null)
})

test('05 A2.6 retain the declared slot, method and receiver throughout a checkpoint', async (t) => {
  const source = rates(1),
    w = source.open()
  t.after(() => w.dispose())
  const store = persistence.memoryStore()
  const original = {
    id: 'history',
    format: 'history@1',
    log: [42],
    read() {
      return { revision: 0, value: this.log }
    },
  }
  const preceding = {
    id: 'audit',
    format: 'audit@1',
    read() {
      Object.assign(original, {
        ...source.linked.contributors(w)[0],
        read: () => ({ revision: 0, value: {} }),
      })
      return { revision: 0, value: [] }
    },
  }
  assert.equal(
    take(
      await field.checkpoint(w, {
        ...slot,
        store,
        expected: 0,
        cursor: 0,
        seed: 42,
        contributors: [preceding, original],
      }),
    ),
    1,
  )
  const members = JSON.parse(take(await store.read(slot.key))!.text).members
  assert.equal(members[3].id, 'history')
  assert.equal(members[3].format, 'history@1')
  assert.deepEqual(JSON.parse(members[3].data), [42])

  const receiver = {
    id: 'history',
    format: 'history@1',
    label: 'saved',
    prepare(value: unknown) {
      return { value: [this.label, value] }
    },
  }
  const recovered = take(
    await field.recover({
      ...slot,
      store,
      ...rates(2),
      participants: [
        {
          id: 'audit',
          format: 'audit@1',
          prepare(value) {
            receiver.id = 'moved'
            return { value }
          },
        },
        receiver,
      ],
    }),
  )
  t.after(() => recovered.world.dispose())
  assert.deepEqual(recovered.participants.history, ['saved', [42]])
})
