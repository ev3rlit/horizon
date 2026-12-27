import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { space } from './task.ts'
import { take } from './host.ts'
import { serve } from './server.mjs'

test('local spectator reads only committed snapshots and cannot send actions or corrupt the journal', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'spellimals-host-'))
  const records = join(dir, 'confirmed.ndjson')
  t.after(() => rm(dir, { recursive: true, force: true }))
  const host = await serve({ records })
  try {
    const { sessions, spectator } = host
    const read = async () => (await fetch(spectator)).json()
    const { session, tokens } = take(sessions.openSession({ space, slots: ['A'] }))
    const batch = sessions.resetBatch({ session, request: 1, rows: [{ token: tokens[0], seed: 47341 }] })
    assert.deepEqual(host.snapshot(), { sequence: 0, rows: [] })
    const token = take(await batch).rows[0].token
    const first = await read()
    assert.equal(first.sequence, 1)
    assert.equal(first.rows[0].event.verdict.frame, 1662)
    assert.equal('point' in first.rows[0].event, false)
    assert.equal('session' in first.rows[0], false)
    assert.equal((await fetch(spectator, { method: 'POST', body: '{}' })).status, 404)
    assert.deepEqual(await read(), first)
    const query = { session, request: 2, rows: [{ token, actions: [8] }] }
    const second = take(await sessions.stepBatch(query))
    assert.deepEqual(second, take(await sessions.stepBatch(query)))
    const last = await read()
    assert.equal(last.sequence, 2)
    assert.equal(last.rows.length, 1)
    assert.equal(last.rows[0].event.verdict.frame, 1413)
    assert.equal(last.rows[0].event.choice.picks[0].card, 'split')
    assert.equal(host.inspect().transitions, 1)
  } finally {
    await host.close()
  }
  const load = async (path) =>
    (await readFile(path, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
  const rows = await load(records)
  assert.deepEqual(
    rows.map((r) => r.token.decision),
    [0, 1],
  )
  assert.equal(rows[1].event.point.observation.length, 1694)
  assert.deepEqual(
    (await load(records + '.attempts.ndjson')).map((r) => r.method),
    ['resetBatch', 'stepBatch', 'stepBatch'],
  )
  await assert.rejects(serve({ records }), { code: 'EEXIST' })
  assert.deepEqual(await load(records), rows)
  const { rooms, leases, workers, outstanding } = host.inspect()
  assert.deepEqual([rooms, leases, workers, outstanding], [0, 0, 0, 0])
})
