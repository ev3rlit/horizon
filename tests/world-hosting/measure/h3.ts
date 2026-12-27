// One process per condition and replicate. Compare the isolated candidate and
// serializer against the actual SQLite commit, outside the live room's lifetime.
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { candidate } from '../../../packages/engine/src/hosting/candidate'
import { linkHosting } from '../../../packages/engine/src/hosting/link'
import { compileHosting } from '../../../packages/engine/src/hosting'
import { sqliteStore } from '../../../packages/engine/src/persistence/sqlite'
import type { SaveStore } from '../../../packages/engine/src/persistence/store'
import { take } from '../h2-fixed'
import { command, get, stocktake } from '../durable'
import { receiver } from '../receiver'
import { savedShopDefinition } from '../server'
import plan from './plan.json' with { type: 'json' }

const { warmups, rounds, cases } = plan.groups.h3
const [delay, length] = cases[Number(process.argv[2])]
const definition = savedShopDefinition()
const linked = linkHosting(...definition)
const build = take(compileHosting(...definition))
const type = 'store',
  name = 'Shop',
  { seed } = plan
const directory = mkdtempSync(join(tmpdir(), 'everlight-h3-'))
const db = new DatabaseSync(join(directory, 'sample.sqlite'))
const buffer = take(sqliteStore(db))
const recipient = receiver(db)
const clock = () => performance.now()

async function run(index: number) {
  const slot = 'Case' + index
  const key = 'hosting/rooms/' + slot
  let storeMs = 0,
    injectedMs = 0,
    committing = false,
    writes = 0
  const store: SaveStore = {
    read: buffer.read,
    async write(...args) {
      if (!committing) return buffer.write(...args)
      writes++
      const start = clock()
      if (delay) await wait(delay)
      const begin = clock()
      injectedMs = begin - start
      const result = await buffer.write(...args)
      storeMs = clock() - begin
      return result
    },
  }
  const room = take(await build.openDurable(type, name, { store, slot, seed, mode: 'create' }))
  const player = take(await room.join('customer', 'Ada'))
  const q = command(player, 2, 'buy', 1)
  let stepMs: number, previous: string
  try {
    take(await room.exchange('customer', command(player, 1, 'buy', 1)))
    take(await room.step())
    if (length === 1) assert.equal(take(await room.flush(recipient)), 1)
    assert.equal(take(await room.exchange('customer', q)).kind, 'accepted')
    previous = take(await buffer.read(key))!.text
    committing = true
    const start = clock()
    take(await room.step())
    stepMs = clock() - start
    committing = false
    assert.equal(writes, 1)
  } finally {
    take(await room.close())
  }
  const text = take(await buffer.read(key))!.text
  const persisted = JSON.parse(text)
  const start = clock()
  const restored = JSON.stringify(persisted)
  const serializeMs = clock() - start
  assert.equal(restored, text)
  const snapshot = JSON.parse(previous).state
  const begin = clock()
  const cloned = structuredClone(snapshot)
  const replay = candidate(linked.project, linked.room(type), name, seed, cloned, 'step')
  const candidateMs = clock() - begin
  assert.deepEqual(JSON.parse(JSON.stringify(replay.world)), persisted.state.world)
  assert.deepEqual(JSON.parse(JSON.stringify(cloned.participants)), persisted.state.participants)
  assert.deepEqual(
    replay.outputs.map((o) => o.value),
    [1],
  )
  const resume = clock()
  const owner = take(await build.openDurable(type, name, { store, slot, mode: 'resume' }))
  const recoveryMs = clock() - resume
  try {
    const pos = take(await owner.inspect())
    assert.deepEqual(
      [pos.steps, pos.positionUs, pos.ownerTerm, pos.outbox.length],
      [2, 16667, 2, length],
    )
    const who = take(await owner.join('customer', 'Ada', player.scope.participantId))
    const reply = take(await get(owner, who, q))
    assert.ok(reply.kind === 'final' && reply.status === 'applied' && reply.step === 2)
    assert.deepEqual(await stocktake(owner), [6, 12, 2])
    assert.equal(take(await owner.flush(recipient)), length)
    assert.equal(take(await owner.flush(recipient)), 0)
    assert.deepEqual(
      db
        .prepare('SELECT rev,idx FROM shipments WHERE slot=? ORDER BY rev,idx')
        .all(slot)
        .map((r) => [r.rev, r.idx]),
      [
        [4, 0],
        [length === 1 ? 7 : 6, 0],
      ],
    )
    assert.equal(db.prepare('SELECT delivered FROM quantities WHERE slot=?').get(slot)?.delivered, 2)
  } finally {
    take(await owner.close())
  }
  return {
    candidateMs,
    serializeMs,
    storeMs,
    recoveryMs,
    injectedMs,
    stepMs,
    bytes: Buffer.byteLength(text),
  }
}

try {
  if (process.argv.includes('--check')) {
    await run(0)
    console.log('H3 replay and ledger agree')
  } else {
    const samples = []
    let rss = 0
    for (let i = 0; i < warmups + rounds; i++) {
      const row = await run(i)
      if (i >= warmups) samples.push(row)
      rss = Math.max(rss, process.memoryUsage.rss())
    }
    console.log(
      JSON.stringify({
        delay,
        length,
        samples,
        rssMiB: rss / 2 ** 20,
        verified: { orders: [1, 1], stock: 6, cash: 12, items: 2, delivered: 2, unconfirmed: 0 },
      }),
    )
  }
} finally {
  db.close()
  rmSync(directory, { recursive: true, force: true })
}
