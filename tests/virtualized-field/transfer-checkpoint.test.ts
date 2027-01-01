import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as field from 'everlight-engine/field'
import * as persistence from 'everlight-engine/persistence'
import * as sqlite from '../../packages/engine/src/persistence/sqlite'
import { advance, data, event, fails, grams, scope, setup, take } from './transfer-fixture'

const slot = { key: 'dunes', plan: 'sim-sand@1' }
const options = { ...slot, expected: 0, seed: 42, cursor: 0 }
const pages = [{ id: 'tile', format: 'density@1', text: 'sand A, B' }]
const target = { ...scope, generation: 2 }
function database() {
  const dir = mkdtempSync(join(tmpdir(), 'everlight-field-'))
  const file = join(dir, 'save.db')
  const db = new DatabaseSync(file)
  return {
    file,
    db,
    dispose() {
      if (db.isOpen) db.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

for (const backend of ['memory', 'sqlite']) {
  test(
    'A2.6 ' +
      backend +
      ' publishes only complete roots before and after writes; ambiguous reply reads back once',
    async (t) => {
      const db = backend === 'sqlite' ? database() : undefined
      t.after(() => db?.dispose())
      const store = db ? take(sqlite.sqliteStore(db.db)) : persistence.memoryStore()
      const original = setup().open()
      const saved = take(await field.checkpoint(original, { ...options, store }))
      assert.equal(saved, 1)
      advance(original, 1, 50000)
      const read = async () => take(await field.recover({ ...slot, store, ...setup(target) }))
      const attempts = { ...options, expected: 1, cursor: 1, pages }
      let writes = 0
      const fault = (before: 'page' | 'root' | 'response'): persistence.SaveStore => ({
        read: store.read,
        async write(key, expected, text) {
          if (key === slot.key) writes++
          if ((before === 'page' && key !== slot.key) || (before === 'root' && key === slot.key))
            throw Error('aborted')
          const result = await store.write(key, expected, text)
          if (before === 'response' && key === slot.key) throw Error('ack lost')
          return result
        },
      })
      for (const when of ['page', 'root'] as const) {
        fails(await field.checkpoint(original, { ...attempts, store: fault(when) }), 'field.checkpoint')
        const old = await read()
        assert.equal(old.revision, 1)
        assert.deepEqual(grams(old.world.read().state), data.sand.statesG[0])
        assert.deepEqual(old.pages, [])
        old.world.dispose()
      }
      const before = writes
      assert.equal(take(await field.checkpoint(original, { ...attempts, store: fault('response') })), 2)
      assert.equal(writes - before, 1)
      fails(await field.checkpoint(original, { ...attempts, store }), 'save.conflict')
      const restored = await read()
      assert.equal(restored.revision, 2)
      assert.equal(restored.boundary.revision, 1)
      assert.equal(restored.boundary.cursor, 1)
      assert.deepEqual(restored.pages, pages)
      assert.deepEqual(grams(restored.world.read().state), data.sand.statesG[1])
      for (const loss of ['missing', 'corrupt']) {
        const bad: persistence.SaveStore = {
          ...store,
          async read(key) {
            const r = await store.read(key)
            if (!r.ok || !r.value || key === slot.key) return r
            return { ok: true, value: loss === 'missing' ? null : { ...r.value, text: 'salt A, B' } }
          },
        }
        const r = await field.recover({ ...slot, store: bad, ...setup(target) })
        assert.equal(r.ok, false)
        assert.deepEqual(grams(original.read().state), data.sand.statesG[1])
      }
      const invalidPlan = await field.recover({ ...slot, plan: 'other', store, ...setup(target) })
      fails(invalidPlan, 'execution.bundle.plan')
      assert.equal((await field.recover({ ...slot, store, ...setup(scope) })).ok, false)
    },
  )
}

test('A2.5 in-flight quantity is restored only once across generations before and after acceptance', async () => {
  const store = persistence.memoryStore()
  const produce: field.TransferBinding['resources']['produce'] = (_, j) => {
    const received = j.ticket.at >= 100000
    return [
      event(
        received
          ? {
              action: 'accept',
              fromUs: 50000,
              toUs: 100000,
              baseRevision: 1,
              sequence: 2,
              flight: { origin: 'east:track:3', sequence: 1 },
              scope: j.ticket.scope,
            }
          : { action: 'send', scope: j.ticket.scope },
      ),
    ]
  }
  let world = setup(scope, produce).open()
  for (let i = 0; i < 4; i++) {
    const revision = take(await field.checkpoint(world, { ...options, expected: i, cursor: i, store }))
    world.dispose()
    world = take(
      await field.recover({ ...slot, store, ...setup({ ...scope, generation: i + 2 }, produce) }),
    ).world
    assert.equal(world.read().state.inTransit.length, i === 1 ? 1 : 0)
    assert.equal(revision, i + 1)
    const s = world.read().state
    assert.equal(
      grams(s).reduce((x, y) => x + y, 0) + s.inTransit.reduce((sum, r) => sum + r.amount, 0),
      1000,
    )
    advance(world, i + 1, (i + 1) * 50000)
  }
  assert.deepEqual(grams(world.read().state), [900, 100, 0, 0])
  assert.equal(world.read().state.revision, 2)
})

test('A2.6 staged receivers are discarded on participant error or missing page', async () => {
  const store = persistence.memoryStore()
  const initial = setup()
  const original = initial.open()
  advance(original, 1, 50000)
  const inventory = initial.linked.contributors(original)
  const extra = { id: 'history', format: 'history@1', read: () => ({ revision: 1, value: ['contact'] }) }
  const request = { ...options, store, pages, contributors: [...inventory, extra] }
  take(await field.checkpoint(original, request))
  advance(original, 2, 100000)
  fails(await field.checkpoint(original, { ...request, expected: 1 }), 'execution.bundle.revision')
  let discarded = 0
  const participants = [
    {
      id: 'inventory',
      format: 'field.inventory.v1',
      prepare(v: unknown) {
        return {
          value: field.transferStateSchema.parse(v),
          discard() {
            discarded++
          },
        }
      },
    },
    {
      id: 'history',
      format: 'history@1',
      prepare() {
        throw Error('missing')
      },
    },
  ]
  fails(
    await field.recover({ ...slot, store, ...setup(target), participants }),
    'execution.bundle.restore',
  )
  assert.equal(discarded, 1)
  const missing: persistence.SaveStore = {
    ...store,
    read(k) {
      return k === slot.key ? store.read(k) : { ok: true, value: null }
    },
  }
  const trusted = [
    participants[0],
    { id: 'history', format: 'history@1', prepare: (value: unknown) => ({ value }) },
  ]
  assert.equal(
    (await field.recover({ ...slot, store: missing, ...setup(target), participants: trusted })).ok,
    false,
  )
  assert.equal(discarded, 2)
  const success = take(await field.recover({ ...slot, store, ...setup(target), participants: trusted }))
  assert.deepEqual(success.participants.inventory, success.world.read().state)
  assert.deepEqual(success.participants.history, ['contact'])
  assert.equal(discarded, 2)
})

test('A2.2 SQLite recovery in a fresh process retains history and applies the remaining deposition once', async (t) => {
  const db = database()
  t.after(() => db.dispose())
  const store = take(sqlite.sqliteStore(db.db))
  const source = setup().open()
  advance(source, 1, 100000)
  take(await field.checkpoint(source, { ...options, cursor: 2, store, pages }))
  source.dispose()
  db.db.close()
  const script = `
    import {DatabaseSync} from 'node:sqlite'
    import * as sqlite from './packages/engine/src/persistence/sqlite.ts'
    import * as field from 'everlight-engine/field'
    import {setup,advance,take,grams} from './tests/virtualized-field/transfer-fixture.ts'
    const db=new DatabaseSync(process.argv[1])
    const fresh=setup({id:'east',generation:2})
    const store=take(sqlite.sqliteStore(db))
    const recovered=take(await field.recover({store,plan:'sim-sand@1',key:'dunes',...fresh}))
    advance(recovered.world,2,200000)
    console.log(JSON.stringify({grams:grams(recovered.world.read().state),pages:recovered.pages}))
    db.close()
  `
  const child = spawnSync(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '-e', script, db.file],
    { encoding: 'utf8' },
  )
  assert.equal(child.status, 0, child.stderr)
  assert.deepEqual(JSON.parse(child.stdout), { grams: data.sand.statesG[4], pages })
})

test('A4.1 prediction only owns an isolated generation and cannot publish a checkpoint', async () => {
  const store = persistence.memoryStore()
  const live = setup().open()
  advance(live, 1, 50000)
  take(await field.checkpoint(live, { ...options, store }))
  const previous = take(live.snapshot())
  const prediction = take(await field.recover({ ...slot, store, ...setup(target), prediction: true }))
  advance(prediction.world, 2, 200000)
  assert.deepEqual(grams(prediction.world.read().state), data.sand.statesG[4])
  fails(await field.checkpoint(prediction.world, { ...options, store, expected: 1 }), 'field.checkpoint')
  assert.deepEqual(take(live.snapshot()), previous)
  assert.equal(take(await store.read(slot.key))?.revision, 1)
})
