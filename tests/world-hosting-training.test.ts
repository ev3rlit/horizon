import assert from 'node:assert/strict'
import test from 'node:test'
import {
  trainingSessions,
  type TrainingPoint,
  type TrainingBatch,
  type TrainingLease,
  type TrainingRow,
} from '../packages/engine/src/hosting/training'
import { take } from './world-hosting/h2-fixed'
import { duelPool, space } from './world-hosting/training/duel'
import { chooseShot } from './world-hosting/training/controller'
import reference from './world-hosting/h2-manual.json' with { type: 'json' }

const settings = { capacity: 4, maxRows: 3, history: 2 }
const first: TrainingPoint = {
  observation: reference.initial,
  mask: Array(8).fill(true),
  atUs: 0,
  ticks: 0,
  reward: 0,
  reason: 'initial',
}
const next: TrainingPoint = { ...first, atUs: 8333, ticks: 1, reason: 'decision' }
const request = (rows: TrainingRow[], actions: number[][]) =>
  rows.map(({ token }, i) => ({ token, actions: actions[i] }))

test('H6-A · negotiate a public space before any lease, then stop on the first winning tick', async () => {
  const { sessions, stats } = duelPool()
  const wrong = structuredClone(space)
  wrong.seats.reverse()
  assert.equal(sessions.openSession({ space: wrong, slots: ['A'] }).ok, false)
  assert.equal(stats.leases, 0)
  const { session, tokens } = take(sessions.openSession({ space, slots: ['A'] }))
  try {
    let [row] = take(
      await sessions.resetBatch({ session, request: 1, rows: [{ token: tokens[0], seed: 71 }] }),
    ).rows
    assert.ok('point' in row)
    assert.deepEqual(row.point.observation, reference.initial)
    for (const [index, d] of reference.decisions.entries()) {
      const from: TrainingPoint = row.point
      const [, , energy, ready] = from.observation
      const attempt = d.left.some((a) => a.id === 'fireAda')
      const direction = (d.left.find((a) => a.id === 'move')?.value ?? 0) + 1
      const actions = [
        direction + (attempt && chooseShot(energy, ready, from.atUs) ? 3 : 0),
        d.right.length,
      ]
      const q: Parameters<typeof sessions.stepBatch>[0] = {
        session,
        request: index + 2,
        rows: [{ token: row.token, actions }],
      }
      const out: TrainingBatch = take(await sessions.stepBatch(q))
      const snapshot = { ...stats }
      assert.deepEqual(take(await sessions.stepBatch(q)), out)
      assert.deepEqual(take(sessions.getResult(qAddress(session, q.request))), out)
      assert.deepEqual(stats, snapshot)
      row = out.rows[0]
      assert.ok('point' in row)
      assert.deepEqual(row.point.observation, d.observation)
      assert.equal(row.point.ticks, index === 3 ? 1 : 12)
      assert.equal(row.point.reason, index === 3 ? 'victory' : 'decision')
    }
    assert.equal(stats.ticks, 37)
    assert.equal(row.status, 'terminal')
    assert.equal(row.point.atUs, 308333)
    assert.deepEqual(row.point.mask, Array(8).fill(false))
    assert.equal(
      take(
        await sessions.stepBatch({ session, request: 6, rows: [{ token: row.token, actions: [1, 0] }] }),
      ).rows[0].status,
      'rejected',
    )
    assert.equal(stats.ticks, 37)
  } finally {
    take(await sessions.closeSession(session))
  }
  assert.equal(stats.leases + stats.worlds, 0)
})

function qAddress(session: string, request: number) {
  return { session, request }
}

test('H6-B · response recovery keeps 2 decisions and 1 terminal, resetting B preserves A and C', async () => {
  const { sessions, stats } = duelPool()
  const { session, tokens } = take(sessions.openSession({ space, slots: ['A', 'B', 'C'] }))
  try {
    const [a, b, c] = take(
      await sessions.resetBatch({
        session,
        request: 38,
        rows: tokens.map((token) => ({ token, seed: 71 })),
      }),
    ).rows
    let middle = b
    for (const [index, actions] of [
      [5, 1],
      [1, 0],
      [0, 0],
    ].entries()) {
      middle = take(
        await sessions.stepBatch({
          session,
          request: 39 + index,
          rows: [{ token: middle.token, actions }],
        }),
      ).rows[0]
    }
    const key = qAddress(session, 42)
    const input = {
      ...key,
      rows: request(
        [a, middle, c],
        [
          [1, 0],
          [4, 0],
          [4, 1],
        ],
      ),
    }
    take(await sessions.stepBatch(input))
    const before = { ...stats }
    const done = take(sessions.getResult(key))
    assert.deepEqual(
      done.rows.map((r) => [r.token.slot, r.status]),
      [
        ['A', 'ready'],
        ['B', 'terminal'],
        ['C', 'ready'],
      ],
    )
    assert.deepEqual(take(await sessions.stepBatch(input)), done)
    assert.deepEqual(stats, before)
    const [left, won, right] = done.rows
    assert.ok('point' in won && won.point.observation[4] === 0)
    const reset = take(
      await sessions.resetBatch({ session, request: 43, rows: [{ token: won.token, seed: 71 }] }),
    )
    assert.deepEqual(reset.rows[0].token, { slot: 'B', generation: 2, episode: 2, decision: 0 })
    assert.deepEqual(take(sessions.getResult(key)), done)
    const follow = take(
      await sessions.stepBatch({
        session,
        request: 44,
        rows: request(
          [left, middle, right],
          [
            [1, 0],
            [1, 0],
            [1, 0],
          ],
        ),
      }),
    )
    assert.deepEqual(
      follow.rows.map((r) => (r.status === 'rejected' ? r.code : r.token.decision)),
      [2, 'training.stale', 2],
    )
    assert.equal(stats.resets, 4)
  } finally {
    take(await sessions.closeSession(session))
  }
  assert.equal(stats.leases + stats.worlds, 0)
})

test('H6-C · one malformed row blocks the batch, action rejection affects only its match', async () => {
  const { sessions, stats } = duelPool()
  const { session, tokens } = take(sessions.openSession({ space, slots: ['A', 'B', 'C'] }))
  try {
    const reset = take(
      await sessions.resetBatch({
        session,
        request: 1,
        rows: tokens.map((token) => ({ token, seed: 71 })),
      }),
    )
    const fresh = reset.rows.slice()
    const input = { session, request: 2, rows: request(fresh, [[1, 0], [1], [1, 0]]) }
    const response = take(await sessions.stepBatch(input))
    assert.equal(response.status, 'rejected')
    assert.equal(stats.ticks, 0)
    input.rows[1].actions.push(0)
    const conflict = await sessions.stepBatch(input)
    assert.ok(!conflict.ok && conflict.error.code === 'training.conflict')
    assert.deepEqual(take(sessions.getResult(qAddress(session, 2))), response)
    const repeat = await sessions.stepBatch({
      ...input,
      request: 3,
      rows: [input.rows[0], input.rows[0]],
    })
    assert.equal(take(repeat).status, 'rejected')
    assert.equal(stats.ticks, 0)
    const first = take(
      await sessions.stepBatch({
        session,
        request: 4,
        rows: request(fresh, [
          [5, 1],
          [1, 999],
          [1, 0],
        ]),
      }),
    )
    assert.deepEqual(
      first.rows.map((r) => r.status),
      ['ready', 'rejected', 'ready'],
    )
    assert.equal(stats.ticks, 24)
    const second = take(
      await sessions.stepBatch({
        session,
        request: 5,
        rows: request(first.rows.slice(), [
          [4, 1],
          [1, 0],
          [1, 0],
        ]),
      }),
    )
    assert.deepEqual(
      second.rows.map((r) => r.status),
      ['rejected', 'ready', 'ready'],
    )
    assert.equal(stats.ticks, 48)
    const expired = await sessions.resetBatch({
      session,
      request: 1,
      rows: tokens.map((token) => ({ token, seed: 71 })),
    })
    assert.ok(!expired.ok && expired.error.code === 'training.expired')
    assert.equal(stats.ticks, 48)
  } finally {
    take(await sessions.closeSession(session))
  }
})

test('H6-C · reserve before execution, retain request order and fence close while matches finish', async () => {
  let leases = 0,
    calls = 0
  const gates = Array.from('ABC', () => {
    let resolve!: (point: TrainingPoint) => void
    const promise = new Promise<TrainingPoint>((done) => {
      resolve = done
    })
    return { promise, resolve }
  })
  const finished: string[] = []
  const sessions = take(
    trainingSessions(space, settings, (_, slot) => {
      leases++
      return {
        reset: () => first,
        step: async () => {
          calls++
          const point = await gates['ABC'.indexOf(slot)].promise
          finished.push(slot)
          return point
        },
        close: () => {
          leases--
        },
      }
    }),
  )
  const { session, tokens } = take(sessions.openSession({ space, slots: ['A', 'B', 'C'] }))
  const other = take(sessions.openSession({ space, slots: ['A'] }))
  assert.equal(sessions.openSession({ space, slots: ['X'] }).ok, false)
  const start = take(
    await sessions.resetBatch({
      session,
      request: 1,
      rows: tokens.map((token) => ({ token, seed: 71 })),
    }),
  )
  const key = qAddress(session, 42)
  const q = {
    ...key,
    rows: request(start.rows.slice(), [
      [1, 0],
      [1, 0],
      [1, 0],
    ]),
  }
  const operation = sessions.stepBatch(q)
  assert.equal(take(sessions.getResult(key)).status, 'pending')
  assert.equal(take(await sessions.stepBatch(q)).status, 'pending')
  const busy = await sessions.stepBatch({ ...q, request: 43 })
  assert.ok(!busy.ok && busy.error.code === 'training.busy')
  const closing = sessions.closeSession(session)
  const lost = sessions.getResult(key)
  assert.ok(!lost.ok && lost.error.code === 'training.session')
  for (const gate of gates.toReversed()) {
    gate.resolve(next)
    await Promise.resolve()
  }
  const complete = take(await operation)
  assert.deepEqual(finished, ['C', 'B', 'A'])
  assert.deepEqual(
    complete.rows.map((r) => r.token.slot),
    ['A', 'B', 'C'],
  )
  assert.equal(calls, 3)
  assert.equal(take(await closing), true)
  assert.equal(take(await sessions.closeSession(session)), false)
  assert.equal(leases, 1)
  take(
    await sessions.resetBatch({
      session: other.session,
      request: 1,
      rows: [{ token: other.tokens[0], seed: 71 }],
    }),
  )
  take(await sessions.closeSession(other.session))
  assert.equal(leases, 0)
})

test('H6-C · partial acquisition releases prior slots and uncertain results isolate one match', async () => {
  let leases = 0,
    uncertain = 0
  const sessions = take(
    trainingSessions(space, settings, (_, slot): TrainingLease => {
      if (slot === 'Broken') throw Error('lease denied')
      let ticks = 0
      leases++
      return {
        reset: () => first,
        step: () => {
          if (slot === 'A') {
            uncertain++
            throw Error('fault after consumption')
          }
          return { ...next, atUs: Math.round((++ticks * 1_000_000) / 120) }
        },
        close: () => {
          leases--
        },
      }
    }),
  )
  assert.equal(sessions.openSession({ space, slots: ['A', 'Broken'] }).ok, false)
  assert.equal(leases, 0)
  const { session, tokens } = take(sessions.openSession({ space, slots: ['A', 'B'] }))
  try {
    const reset = take(
      await sessions.resetBatch({
        session,
        request: 1,
        rows: tokens.map((token) => ({ token, seed: 71 })),
      }),
    )
    const q = {
      session,
      request: 2,
      rows: request(reset.rows.slice(), [
        [1, 0],
        [1, 0],
      ]),
    }
    const reply = take(await sessions.stepBatch(q))
    assert.deepEqual(
      reply.rows.map((r) => r.status),
      ['unknown', 'ready'],
    )
    assert.deepEqual(take(await sessions.stepBatch(q)), reply)
    const again = take(
      await sessions.stepBatch({
        ...q,
        request: 3,
        rows: request(reply.rows.slice(), [
          [1, 0],
          [1, 0],
        ]),
      }),
    )
    assert.deepEqual(
      again.rows.map((r) => r.status),
      ['rejected', 'ready'],
    )
    assert.equal(uncertain, 1)
  } finally {
    take(await sessions.closeSession(session))
  }
  assert.equal(leases, 0)
})
