import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { fork, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { sqliteStore } from '../packages/engine/src/persistence/sqlite'
import { take } from './world-hosting/h2-fixed'
import { durablePlan, command, get, stocktake } from './world-hosting/durable'
import { receiver } from './world-hosting/receiver'

const child = fileURLToPath(new URL('./world-hosting/durable-process.ts', import.meta.url))
function database(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'everlight-hosting-'))
  const file = join(dir, 'room.sqlite')
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  return file
}
for (const cut of ['before-admit', 'after-admit', 'before-final', 'after-final', 'after-payment']) {
  test('H3-A/B · SQLite survives SIGKILL at ' + cut, async (t) => {
    const file = database(t)
    const run = spawnSync(process.execPath, ['--import', 'tsx', child, file, cut], {
      timeout: 30000,
      encoding: 'utf8',
    })
    assert.equal(run.signal, 'SIGKILL', run.stderr)
    const db = new DatabaseSync(file)
    t.after(() => db.close())
    const store = take(sqliteStore(db))
    const q = JSON.parse(readFileSync(file + '.request', 'utf8'))
    const r = take(await durablePlan().openDurable('persistent', 'Shop', { mode: 'resume', store }))
    try {
      const who = take(await r.join('customer', 'Ada', q.scope.participantId))
      const prior = take(await get(r, who, q))
      assert.equal(
        prior.kind,
        cut === 'before-admit'
          ? 'notAccepted'
          : cut === 'after-admit' || cut === 'before-final'
            ? 'accepted'
            : 'final',
      )
      assert.deepEqual(await stocktake(r), prior.kind === 'final' ? [6, 12, 2] : [8, 20, 0])
      if (prior.kind === 'notAccepted') take(await r.exchange('customer', command(who, 1, 'buy', 2)))
      if (prior.kind !== 'final') take(await r.step())
      const state = take(await r.inspect())
      assert.equal(state.steps, 1)
      assert.equal(state.outbox.length, 1)
      assert.deepEqual(await stocktake(r), [6, 12, 2])
      const receive = receiver(db)
      const paid = () =>
        db.prepare("SELECT delivered FROM quantities WHERE slot='Shop'").get()?.delivered ?? 0
      assert.equal(paid(), cut === 'after-payment' ? 2 : 0)
      const out = state.outbox[0]
      assert.throws(() => receive(out, 1), /stale owner/)
      assert.equal(take(await r.flush(receive)), 1)
      assert.equal(take(await r.flush(receive)), 0)
      assert.throws(
        () => receive({ ...out, output: { ...out.output, value: 3 } }, state.ownerTerm),
        /different delivery/,
      )
      assert.equal(paid(), 2)
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM shipments').get()?.n, 1)
    } finally {
      take(await r.close())
    }
  })
}
test(
  'H3-C · two processes read the same slot before takeover; old polls, payments and writes are fenced',
  { timeout: 45000 },
  async (t) => {
    const file = database(t)
    const db = new DatabaseSync(file)
    t.after(() => db.close())
    const store = take(sqliteStore(db))
    const p = durablePlan()
    const r = take(await p.openDurable('persistent', 'Shop', { mode: 'create', store }))
    const a = take(await r.join('customer', 'Ada'))
    take(await r.exchange('customer', command(a, 1, 'buy', 2)))
    take(await r.step())
    const prior = take(await r.inspect())
    const contenders = [1, 2].map(() => {
      const c = fork(child, [file, 'race'], { execArgv: ['--import', 'tsx'] })
      const ended = once(c, 'exit')
      t.after(() => {
        if (c.exitCode === null && c.signalCode === null) c.kill()
      })
      const message = () =>
        Promise.race([
          once(c, 'message').then(([msg]) => msg),
          ended.then(() => {
            throw Error('claimant exited early')
          }),
        ])
      return { c, ended, ready: message(), message }
    })
    assert.deepEqual(await Promise.all(contenders.map((c) => c.ready)), ['ready', 'ready'])
    const done = contenders.map((c) => c.message())
    for (const { c } of contenders) c.send('claim')
    assert.deepEqual((await Promise.all(done)).sort(), ['claimed', 'save.conflict'])
    for (const { ended } of contenders) assert.equal((await ended)[0], 0)
    const row = take(await store.read('hosting/rooms/Shop'))!
    assert.equal(row.revision, prior.revision + 1)
    assert.equal(JSON.parse(row.text).ownerTerm, 2)
    let reads = 0
    const operations = await Promise.all([
      r.poll('customer', 'Ada'),
      r.flush(() => {
        reads++
      }),
      r.step(),
      r.exchange('customer', command(a, 2, 'buy', 1)),
    ])
    assert.ok(operations.every((o) => !o.ok))
    assert.equal(reads, 0)
    assert.deepEqual(take(await store.read('hosting/rooms/Shop')), row)
    take(await r.close())
  },
)

test('H3-B · a partial same-revision payment remains idempotent through SQLite takeover', async (t) => {
  const db = new DatabaseSync(database(t))
  t.after(() => db.close())
  const store = take(sqliteStore(db)),
    pay = receiver(db),
    plan = durablePlan()
  let owner = take(await plan.openDurable('persistent', 'Shop', { store, seed: 71, mode: 'create' }))
  const delivered = () =>
    db
      .prepare('SELECT rev,idx FROM shipments ORDER BY rev,idx')
      .all()
      .map((r) => [r.rev, r.idx])
  try {
    const who = take(await owner.join('customer', 'Ada'))
    for (const n of [1, 2]) take(await owner.exchange('customer', command(who, n, 'buy', 1)))
    take(await owner.step())
    const initial = take(await owner.inspect())
    assert.equal(initial.outbox.length, 2)
    const rev = initial.revision
    const half = await owner.flush((item, term) => {
      if (item.index === 1) throw Error('lost receiver')
      pay(item, term)
    })
    assert.equal(half.ok, false)
    assert.deepEqual(delivered(), [[rev, 0]])
    assert.equal(take(await owner.inspect()).acknowledged, 0)
    take(await owner.close())
    owner = take(await plan.openDurable('persistent', 'Shop', { store, mode: 'resume' }))
    assert.throws(() => pay(initial.outbox[1], initial.ownerTerm), /stale owner/)
    assert.deepEqual(delivered(), [[rev, 0]])
    assert.equal(take(await owner.flush(pay)), 2)
    assert.equal(take(await owner.flush(pay)), 0)
    assert.deepEqual(delivered(), [
      [rev, 0],
      [rev, 1],
    ])
    assert.equal(db.prepare('SELECT delivered FROM quantities').get()?.delivered, 2)
    assert.deepEqual(await stocktake(owner), [6, 12, 2])
    assert.equal(take(await owner.inspect()).acknowledged, rev)
  } finally {
    take(await owner.close())
  }
})
