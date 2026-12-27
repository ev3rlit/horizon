import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { sqliteStore } from '../packages/engine/src/persistence/sqlite'
import { at, component, emit, entity, game, seconds, when } from '../packages/engine/src/composition'
import { savedShopDefinition } from './world-hosting/server'
import { compileHosting, openDurableExecution } from '../packages/engine/src/hosting'
import { compileNetwork } from '../packages/engine/src/network'
import { cash, counter } from './network-counter'
import { command, durablePlan } from './world-hosting/durable'
import { take } from './world-hosting/h2-fixed'
import { available, exercise } from './world-hosting/h2-execution'
import { receiver } from './world-hosting/receiver'

function database(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'everlight-ledger-audit-'))
  const file = join(dir, 'audit.sqlite')
  const db = new DatabaseSync(file)
  t.after(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return { db, file, store: take(sqliteStore(db)) }
}

test('H3-A/B/C · takeover between payment and acknowledgement fences the old writer and leaves the v1 slot intact', async (t) => {
  const { db, store, file } = database(t)
  const slots = compileNetwork(counter()).rooms(store)
  const original = take(await slots.create('Shop', { seed: 71 }))
  try {
    const hello = take(await original.exchange('Ada', { version: 1, kind: 'join' }))
    assert.equal(hello.kind, 'snapshot')
    take(
      await original.exchange('Ada', {
        version: 1,
        kind: 'act',
        session: hello.session,
        epoch: hello.epoch,
        sequence: 1,
        id: 'buy',
        value: 3,
      }),
    )
    assert.equal(original.read(cash), 8)
  } finally {
    await original.close()
  }
  const v1 = take(await store.read('network/rooms/Shop'))
  assert.ok(v1)
  const owner = take(
    await durablePlan().openDurable('persistent', 'Shop', { mode: 'create', seed: 71, store }),
  )
  try {
    const who = take(await owner.join('customer', 'Ada'))
    const request = command(who, 1, 'buy', 2)
    take(await owner.exchange('customer', request))
    take(await owner.step())
    const pay = receiver(db)
    const child = fileURLToPath(new URL('./world-hosting/ledger-takeover.ts', import.meta.url))
    let reply: SpawnSyncReturns<string> | undefined
    const late = await owner.flush((item, term) => {
      pay(item, term)
      // The original process still owes its acknowledgement when the other one takes over.
      reply = spawnSync(process.execPath, ['--import', 'tsx', child, file], {
        encoding: 'utf8',
        timeout: 30000,
      })
    })
    assert.ok(reply)
    assert.equal(reply.status, 0, reply.stderr)
    const committed = {
      steps: 1,
      accepted: 1,
      finalized: 1,
      stock: 6,
      cash: 12,
      items: 2,
      payments: 1,
      delivered: 2,
    }
    assert.deepEqual(JSON.parse(reply.stdout), {
      before: { ...committed, revision: 4, term: 1, pending: 1, acknowledged: 0 },
      after: { ...committed, revision: 6, term: 2, pending: 0, acknowledged: 4 },
      replayed: 1,
    })
    assert.equal(!late.ok && late.error.code, 'save.conflict')
    const stale = await owner.poll('customer', 'Ada')
    assert.equal(!stale.ok && stale.error.code, 'hosting.closed')
    assert.deepEqual(
      db
        .prepare("SELECT slot,rev,idx,json_extract(body,'$.value') AS qty FROM shipments")
        .all()
        .map((row) => [row.slot, row.rev, row.idx, row.qty]),
      [['Shop', 4, 0, 2]],
    )
    assert.deepEqual(take(await store.read('network/rooms/Shop')), v1)
    const resumed = take(await slots.resume('Shop'))
    try {
      assert.equal(resumed.read(cash), 8)
      assert.deepEqual(
        resumed.outbox().map((row) => row.output.value),
        [3],
      )
    } finally {
      await resumed.close()
    }
  } finally {
    take(await owner.close())
  }
})

test('H3-D · an outbox must describe declared outputs from closed simulation time', async (t) => {
  const { db, store } = database(t)
  const plan = durablePlan()
  const open = (mode: 'create' | 'resume') =>
    plan.openDurable('persistent', 'Shop', { mode, store, seed: 71 })
  const owner = take(await open('create'))
  try {
    const who = take(await owner.join('customer', 'Ada'))
    take(await owner.exchange('customer', command(who, 1, 'buy', 2)))
    take(await owner.step())
  } finally {
    take(await owner.close())
  }
  const row = db.prepare('SELECT revision,data FROM everlight_saves').get()!
  const replace = db.prepare('UPDATE everlight_saves SET data=?')
  for (const patch of [
    { time: 0.008334 },
    { time: 0.0000001 },
    { name: 'absent' },
    { rule: 'Counter#1' },
    { entity: 'Absent' },
  ]) {
    const doc = JSON.parse(String(row.data))
    Object.assign(doc.state.outbox[0].output, patch)
    replace.run(JSON.stringify(doc))
    const candidate = await open('resume')
    if (candidate.ok) await candidate.value.close()
    assert.equal(!candidate.ok && candidate.error.code, 'hosting.incompatible', JSON.stringify(patch))
    assert.equal(db.prepare('SELECT revision FROM everlight_saves').get()?.revision, 4)
  }
  replace.run(String(row.data))
  const next = take(await open('resume'))
  try {
    assert.equal(take(await next.flush(receiver(db))), 1)
  } finally {
    take(await next.close())
  }
})

test('H3-D · scene emissions may be out of time order within one commit, never across steps', async (t) => {
  const { db, store } = database(t)
  const [spec, project, policies] = savedShopDefinition()
  const lights = game(
    entity(
      'Lantern',
      component('on', 1),
      when(at(seconds(0)), emit('ready')),
      when(at(seconds(0.006)), emit('late')),
      when(at(seconds(0.012)), emit('next')),
    ),
  )
  const bells = game(entity('Bell', component('on', 1), when(at(seconds(0.003)), emit('early'))))
  const scenes = [
    { id: 'east', scene: 'Lights' },
    { id: 'west', scene: 'Bells' },
  ]
  const plan = take(
    compileHosting(
      spec,
      {
        ...project,
        scenes: [
          { id: 'Lights', game: lights },
          { id: 'Bells', game: bells },
        ],
        definitions: [{ ...project.definitions[0], scenes }],
      },
      policies,
    ),
  )
  const open = (mode: 'create' | 'resume') =>
    plan.openDurable('store', 'Market', { store, seed: 71, mode })
  let owner = take(await open('create'))
  try {
    take(await owner.step(2))
  } finally {
    take(await owner.close())
  }
  const row = db.prepare('SELECT revision,data FROM everlight_saves').get()!
  assert.equal(row.revision, 3)
  // The second step must not predate the latest output of the first step.
  db.exec("UPDATE everlight_saves SET data=json_set(data,'$.state.outbox[3].output.time',0.004)")
  const conflict = await open('resume')
  if (conflict.ok) await conflict.value.close()
  assert.equal(!conflict.ok && conflict.error.code, 'hosting.incompatible')
  assert.equal(db.prepare('SELECT revision FROM everlight_saves').get()?.revision, 3)
  db.prepare('UPDATE everlight_saves SET data=?').run(String(row.data))
  owner = take(await open('resume'))
  try {
    take(await owner.step())
    const sent: [number, number, string, number][] = []
    take(
      await owner.flush(({ revision, index, output }) => {
        sent.push([revision, index, output.name, output.time])
      }),
    )
    assert.deepEqual(sent, [
      [1, 0, 'ready', 0],
      [2, 0, 'late', 0.006],
      [2, 1, 'early', 0.003],
      [3, 0, 'next', 0.012],
    ])
  } finally {
    take(await owner.close())
  }
})

test(
  'H3-D · Execution rejects conflicting pending emissions but retains those older than command history',
  { skip: !available },
  async (t) => {
    const { db, store } = database(t)
    const { runtime, room } = await exercise()
    const open = (mode: 'create' | 'resume') =>
      openDurableExecution(runtime, room('Score'), { mode, store, history: 1, contract: 'score' })
    let owner = take(await open('create'))
    try {
      take(await owner.submit({ id: 1, through: 8333 }))
      take(await owner.submit({ id: 2, through: 16667 }))
      take(await owner.submit({ id: 3, through: 33333 }, 1))
    } finally {
      take(await owner.close())
    }
    const row = db.prepare('SELECT revision,data FROM everlight_saves').get()!
    const replace = db.prepare('UPDATE everlight_saves SET data=?')
    for (const patch of [{ at: 33333 }, { at: 20000 }, { port: 'other' }, { outputRevision: 99 }]) {
      const doc = JSON.parse(String(row.data))
      assert.equal(doc.state.entries[0].seq, 2)
      Object.assign(doc.state.outbox[2], patch)
      replace.run(JSON.stringify(doc))
      const candidate = await open('resume')
      if (candidate.ok) await candidate.value.close()
      assert.equal(!candidate.ok && candidate.error.code, 'hosting.incompatible', JSON.stringify(patch))
      assert.equal(db.prepare('SELECT revision FROM everlight_saves').get()?.revision, row.revision)
    }
    replace.run(String(row.data))
    owner = take(await open('resume'))
    try {
      const received: number[] = []
      take(await owner.resume(3))
      assert.equal(
        take(
          await owner.flush((o) => {
            received.push(o.at)
          }),
        ),
        4,
      )
      assert.deepEqual(received, [8333, 16667, 25000, 33333])
    } finally {
      take(await owner.close())
    }
  },
)
