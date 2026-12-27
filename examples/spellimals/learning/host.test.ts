import test from 'node:test'
import assert from 'node:assert/strict'
import { space } from './task'
import { createHost, take, type RecordRow } from './host'
import { resident } from './worker'

const slots = ['A', 'B', 'C', 'D']
type Host = ReturnType<typeof createHost>

async function shutdown(host: Host) {
  await Promise.all([host.close(), host.close()])
  const { leases, sessions, rooms, outstanding, workers } = host.inspect()
  assert.deepEqual([leases, sessions, rooms, outstanding, workers], [0, 0, 0, 0, 0])
  assert.equal(host.sessions.openSession({ space, slots }).ok, false)
}

async function begin(host: Host, seeds = [47341, 102, 110000, 110001]) {
  const { sessions: api } = host
  const { session, tokens } = take(api.openSession({ space, slots }))
  const rows = tokens.map((token, i) => ({ token, seed: seeds[i] }))
  const first = take(await api.resetBatch({ session, request: 1, rows }))
  assert.deepEqual(
    first.rows.map((r) => r.status),
    slots.map(() => 'ready'),
  )
  return { session, start: first.rows.map((r) => r.token), api }
}

async function journey(serial: boolean) {
  const records: RecordRow[] = []
  const host = createHost({ serial, record: (r) => records.push(r), drop: 2 })
  try {
    const { session, start, api } = await begin(host)
    const order = serial ? [0, 1, 2, 3] : [3, 1, 0, 2]
    const current = [...start]
    for (let decision = 0; decision < 4; decision++) {
      const rows = order.map((i) => {
        const token = current[i]
        const last = records.findLast((r) => r.slot === token.slot)!
        const a =
          i === 0
            ? [8, 2, 0, 1][decision]
            : i === 1
              ? [14, 0, 14, 0][decision]
              : last.event.point.mask.indexOf(true)
        return { token, actions: [a] }
      })
      const request = decision + 2
      const input = { session, request, rows }
      if (decision === 0) {
        const pending = api.stepBatch(input)
        assert.equal(take(api.getResult({ session, request })).status, 'pending')
        assert.equal(take(await api.stepBatch(input)).status, 'pending')
        await assert.rejects(pending, /injected response loss/)
      }
      const batch = take(await api.stepBatch(input))
      assert.deepEqual(batch, take(api.getResult({ session, request })))
      assert.deepEqual(
        batch.rows.map((r) => r.token.slot),
        order.map((i) => slots[i]),
      )
      for (const row of batch.rows) {
        const i = slots.indexOf(row.token.slot)
        assert.equal(row.status, decision === 3 ? 'terminal' : 'ready')
        assert.equal(row.token.decision, decision + 1)
        current[i] = row.token
      }
      assert.equal(records.length, 4 * (decision + 2))
      assert.equal(host.snapshot().sequence, records.length)
      const conflict = await api.stepBatch({ ...input, rows: [...rows].reverse() })
      assert.equal(!conflict.ok && conflict.error.code, 'training.conflict')
    }
    const last = records.findLast((r) => r.slot === 'A')!.event
    assert.deepEqual([last.verdict.frame, last.point.atUs], [1754, 114966667])
    const b = records.findLast((r) => r.slot === 'B')!.event
    assert.deepEqual([b.party.dawn.units.length, b.verdict.frame], [7, 636])
    assert.equal(host.inspect().transitions, 16)
    assert.equal(host.snapshot().rows.length, 4)
    return records
  } finally {
    await shutdown(host)
  }
}

test('P2-A/B: four complete journeys agree after response loss and D,B,A,C replay', async () => {
  const serial = await journey(true)
  const workers = await journey(false)
  const lanes = new Map<string, number>()
  for (const row of workers) {
    assert.ok(row.threadId > 0)
    lanes.set(row.slot, lanes.get(row.slot) ?? row.threadId)
    assert.equal(row.threadId, lanes.get(row.slot))
    const ref = serial.find((r) => r.slot === row.slot && r.request === row.request)!
    assert.equal(ref.threadId, 0)
    assert.deepEqual(row.event, ref.event)
  }
  const threads = [...lanes.values()]
  assert.equal(new Set(threads).size, 2)
  for (const t of threads) assert.equal(threads.filter((i) => i === t).length, 2)
})

test('P2-B: a rejected or expired request cannot consume another action', async () => {
  const records: RecordRow[] = []
  const host = createHost({ serial: true, record: (r) => records.push(r) })
  const api = host.sessions
  try {
    const invalid = { ...space, fields: [...space.fields].reverse() }
    const result = api.openSession({ space: invalid, slots })
    assert.equal(!result.ok && result.error.code, 'training.spec')
    assert.equal(host.inspect().leases, 0)
    const { session, tokens } = take(api.openSession({ space, slots: ['A'] }))
    const stale = tokens[0]
    const input = { session, request: 1, rows: [{ token: stale, seed: 47341 }] }
    const token = take(await api.resetBatch(input)).rows[0].token
    const wrong = { token, actions: [1] }
    for (let request = 2; request <= 17; request++) {
      const first = request === 2
      const rows = first ? [wrong, wrong] : [{ token: request === 3 ? stale : token, actions: [1] }]
      const batch = take(await api.stepBatch({ session, request, rows }))
      if (first) assert.equal(batch.code, 'training.shape')
      else
        assert.equal(
          'code' in batch.rows[0] && batch.rows[0].code,
          request === 3 ? 'training.stale' : 'training.action',
        )
    }
    for (const old of [api.getResult({ session, request: 1 }), await api.resetBatch(input)])
      assert.equal(!old.ok && old.error.code, 'training.expired')
    assert.equal(records.length, 1)
  } finally {
    await shutdown(host)
  }
})

test('P2-C: reassign B alone, isolate an in-flight worker loss and recover only confirmed rows', async () => {
  const records: RecordRow[] = []
  const host = createHost({ record: (r) => records.push(r) })
  try {
    const { session, start, api } = await begin(host, [47341, 102, 47341, 47341])
    let request = 1,
      token = start[1]
    for (const action of [14, 0, 14, 0]) {
      const row = take(
        await api.stepBatch({ session, request: ++request, rows: [{ token, actions: [action] }] }),
      ).rows[0]
      token = row.token
    }
    const reset = take(
      await api.resetBatch({ session, request: ++request, rows: [{ token, seed: 110002 }] }),
    ).rows[0]
    assert.equal(reset.token.generation, 2)
    const stale = take(
      await api.stepBatch({ session, request: ++request, rows: [{ token, actions: [8] }] }),
    ).rows[0]
    assert.equal('code' in stale && stale.code, 'training.stale')
    assert.deepEqual(
      records.filter((r) => r.slot !== 'B').map((r) => r.token),
      [start[0], start[2], start[3]],
    )
    const original = records[0].address!
    const pending = api.stepBatch({
      session,
      request: ++request,
      rows: [0, 3].map((i) => ({ token: start[i], actions: [8] })),
    })
    // Allow the registry's dispatch microtask to run, but do not yield to worker replies.
    await Promise.resolve()
    assert.equal(host.inspect().outstanding, 2)
    await host.terminate(original.worker)
    const batch = take(await pending)
    assert.deepEqual(
      batch.rows.map((r) => r.status),
      ['unknown', 'ready'],
    )
    assert.equal(records.at(-1)!.slot, 'D')
    assert.equal(records.at(-1)!.event.point.ticks, 1413)
    const blocked = take(
      await api.resetBatch({ session, request: ++request, rows: [{ token: start[0], seed: 102 }] }),
    )
    assert.equal('code' in blocked.rows[0] && blocked.rows[0].code, 'training.isolated')
    await assert.rejects(host.recover(records), /close the original/)
    const prefix = JSON.parse(JSON.stringify(records))
    await Promise.all([api.closeSession(session), api.closeSession(session)])
    const closed = host.inspect()
    assert.deepEqual([closed.leases, closed.rooms, closed.sessions], [0, 0, 0])
    assert.equal(api.getResult({ session, request: 1 }).ok, false)
    const recovery = await host.recover(records)
    assert.notEqual(recovery.session, session)
    assert.deepEqual(
      recovery.tokens.map((t) => [t.generation, t.decision]),
      [
        [1, 0],
        [2, 0],
        [1, 0],
        [1, 1],
      ],
    )
    assert.equal(host.inspect().transitions, 5)
    assert.equal(host.inspect().replays, prefix.length)
    assert.equal(host.snapshot().sequence, prefix.length)
    assert.ok(records.slice(prefix.length).every((r) => r.recoveryOf === session))
    const step = take(
      await api.stepBatch({
        session: recovery.session,
        request: recovery.request + 1,
        rows: [0, 2].map((i) => ({ token: recovery.tokens[i], actions: [8] })),
      }),
    )
    for (const r of step.rows) assert.deepEqual('point' in r && r.point, prefix.at(-1).event.point)
    await api.closeSession(recovery.session)
    await assert.rejects(host.recover(prefix.slice(0, -1)), /incomplete confirmed prefix/)
    prefix[0].event.verdict.damage[0]++
    await assert.rejects(host.recover(prefix), /recovery mismatch/)
    assert.equal(host.inspect().leases, 0)
  } finally {
    await shutdown(host)
  }
})

test('host-only rooms guard the control boundary and the tick budget', async () => {
  const room = resident()
  assert.equal((await room.join('A', 'peer')).ok, false)
  const budget = { maxSteps: 1, pending: 1, outputs: 1 }
  assert.equal(
    (await room.control({ kind: 'step', episode: 1, previousDecision: 0, action: 0 }, budget)).ok,
    false,
  )
  const reset = room.control({ kind: 'reset', seed: 47341 }, budget)
  assert.deepEqual(room.pressure(), { pending: 1, outputs: 0 })
  await assert.rejects(Promise.resolve(reset), /invalid battle boundary/)
  assert.deepEqual(await room.pressure(), { pending: 0, outputs: 0 })
  assert.equal((await room.control({ kind: 'reset', seed: 47341 }, budget)).ok, false)
  take(await room.close())
})

test('never publish an unrecorded transition after an evidence sink fails', async () => {
  const host = createHost({
    serial: true,
    record() {
      throw Error('disk full')
    },
  })
  try {
    const { sessions } = host
    const { session, tokens } = take(sessions.openSession({ space, slots: ['A'] }))
    const reset = { session, request: 1, rows: [{ token: tokens[0], seed: 47341 }] }
    const result = await sessions.resetBatch(reset)
    assert.equal(!result.ok && result.error.code, 'training.evidence')
    for (const retry of [
      sessions.getResult({ session, request: 1 }),
      await sessions.resetBatch(reset),
    ]) {
      assert.equal(!retry.ok && retry.error.code, 'training.evidence')
    }
    const stats = host.inspect()
    assert.equal(stats.preparations, 1)
    assert.equal(stats.traceErrors, 1)
    assert.equal(host.snapshot().sequence, 0)
  } finally {
    await shutdown(host)
  }
})

test('close before a reset releases the four reservations without starting a worker', async () => {
  const host = createHost()
  try {
    const { sessions } = host
    const { session } = take(sessions.openSession({ space, slots }))
    assert.equal(host.inspect().leases, 4)
    assert.equal(host.inspect().workers, 0)
    const other = sessions.openSession({ space, slots: ['X'] })
    assert.equal(!other.ok && other.error.code, 'training.capacity')
    assert.equal(take(await sessions.closeSession(session)), true)
    assert.equal(host.inspect().leases, 0)
    assert.equal(take(await sessions.closeSession(session)), false)
  } finally {
    await shutdown(host)
  }
})
