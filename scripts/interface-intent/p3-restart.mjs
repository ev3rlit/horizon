// Each process sees only the SQLite slot. No host, approval or room object crosses the boundary.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { sqliteStore } from '../../packages/engine/src/persistence/sqlite.ts'
import { openDelegatedShop } from '../../examples/interface-intent/delegated-shop.ts'
import { value } from '../../examples/interface-intent/shop-network.ts'

async function run(db, phase) {
  const shop = await openDelegatedShop(value(sqliteStore(db)), { resume: phase !== 'accept' })
  try {
    if (phase === 'accept') {
      await shop.advance(100_000)
      assert.equal(await shop.submit(await shop.approve()), 'accepted')
    } else if (phase === 'apply') {
      assert.notEqual(await shop.commit(), 'applied')
      assert.ok(await shop.resume())
      await shop.reprice(3)
      assert.equal(await shop.commit('R1', true), 'pending')
    } else if (phase === 'settle') {
      await shop.reprice(4)
      assert.equal(value(await shop.edit(1)).revision, 4)
      await shop.advance(1_000_001)
      assert.equal(await shop.resolve(), 'applied')
    } else {
      const before = await shop.read()
      assert.equal(await shop.resolve(), 'applied')
      assert.deepEqual(await shop.read(), before)
    }
    const { delegation: d, cash, items, outputs, tick } = await shop.read()
    const [o] = d.orders
    assert.deepEqual([d.requests, d.orders.length, o.id, o.review.revision], [1, 1, 'R1', 3])
    return {
      phase,
      generation: d.generation,
      tick,
      revision: d.intent.revision,
      original: o.review.revision,
      status: o.status,
      record: o.recordRevision,
      requests: d.requests,
      reserved: d.reserved.coin,
      spent: d.spent.coin,
      cash,
      items,
      outputs,
    }
  } finally {
    await shop.close()
  }
}

if (process.argv[2] === '--phase') {
  const db = new DatabaseSync(process.argv[4])
  try {
    console.log(JSON.stringify(await run(db, process.argv[3])))
  } finally {
    db.close()
  }
} else {
  const dir = mkdtempSync(join(tmpdir(), 'everlight-delegation-'))
  try {
    const rows = ['accept', 'apply', 'settle', 'reread'].map((phase) =>
      JSON.parse(
        execFileSync(
          process.execPath,
          ['--import', 'tsx', import.meta.filename, '--phase', phase, join(dir, 'orders.db')],
          { encoding: 'utf8' },
        ),
      ),
    )
    assert.deepEqual(
      rows.map((r) => [
        r.generation,
        r.revision,
        r.status,
        r.record,
        r.reserved,
        r.spent,
        r.cash,
        r.items,
        r.outputs,
      ]),
      [
        [1, 3, 'accepted', 1, 8, 0, 20, 0, []],
        [2, 3, 'pending', 2, 8, 0, 14, 2, [2]],
        [3, 4, 'applied', 3, 0, 6, 14, 2, [2]],
        [4, 4, 'applied', 3, 0, 6, 14, 2, [2]],
      ],
    )
    console.log(JSON.stringify(rows, null, 2))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
