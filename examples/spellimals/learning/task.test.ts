import test from 'node:test'
import assert from 'node:assert/strict'
import { trainingSessions, type TrainingLease } from 'everlight-engine/hosting'
import type { Result } from 'everlight-engine/result'
import { createLease, space, type JourneyEvent } from './task'
import { manifest } from './spec'
function ok<T>(result: Result<T>) {
  if (!result.ok) throw Error(result.error.code)
  return result.value
}
const registry = (acquire: () => TrainingLease) =>
  ok(trainingSessions(space, { capacity: 1, maxRows: 1, history: 16 }, acquire))
test('P1-A field order, raw ratios, zero padding, named actions and old spec rejection', () => {
  let acquired = 0
  const sessions = registry(() => {
    acquired++
    return createLease()
  })
  const wrong = structuredClone(space)
  wrong.fields.reverse()
  assert.equal(sessions.openSession({ space: wrong, slots: ['A'] }).ok, false)
  assert.equal(acquired, 0)
  assert.equal(
    manifest().space_sha256,
    '9c8f56595e97aedaae6b9704d87f57d918307d2291e0d0a2012516875171b1a5',
  )
  assert.equal(space.seats[0].actions[8], 'h1.u0')
  const lease = createLease()
  const p = lease.reset(47341)
  assert.deepEqual(p.observation.slice(0, 14), [
    1 / 5,
    -1,
    1662 / 2100,
    338 / 850,
    439 / 951,
    0,
    0,
    3 / 7,
    3 / 7,
    3 / 6,
    1 / 4,
    3 / 6,
    1 / 4,
    0,
  ])
  const val = (name: string) => p.observation[space.fields.indexOf(name)]
  assert.equal(val('unit.dawn.0.health'), 134 / 262)
  for (const k of [
    'unit.dawn.0.form.projectile',
    'unit.dawn.0.element.ice',
    'unit.dawn.0.skill.meteor',
    'hand.1.card.split',
  ])
    assert.equal(val(k), 1)
  assert.ok(p.observation.slice(14 + 3 * 86, 530).every((x) => x === 0))
  assert.ok(p.observation.slice(1046 + 3 * 108).every((x) => x === 0))
  assert.equal(lease.step([8]).observation[5], 15 / 45)
  lease.close()
})
for (const [seed, moves, expected, atUs] of [
  [47341, [8, 2, 0, 1], [-0.1, 0.1, 0.1, -1], 114966667],
  [47341, [0, 2, 0, 2], [0.1, 0.1, 0.1, -1], 123766667],
  [102, [14, 0, 14, 0], null, null],
] as const) {
  test('P1-B/C public single seat ' + seed + ' / ' + moves.join(','), async () => {
    const records: JourneyEvent[] = []
    const api = registry(() => createLease((r) => records.push(r)))
    const { session, tokens } = ok(api.openSession({ space, slots: ['A'] }))
    let token = tokens[0],
      request = 0
    const reset = async () =>
      ok(await api.resetBatch({ session, request: ++request, rows: [{ token, seed }] })).rows[0]
    const step = async (a: number) =>
      ok(await api.stepBatch({ session, request: ++request, rows: [{ token, actions: [a] }] })).rows[0]
    try {
      const initial = await reset()
      assert.ok('point' in initial)
      assert.deepEqual([initial.point.ticks, initial.point.reward, initial.point.atUs], [0, 0, 0])
      token = initial.token
      const bad = await step(41)
      assert.equal(bad.status, 'rejected')
      assert.deepEqual(bad.token, token)
      assert.equal(records.length, 1)
      let ticks = 0
      for (const [i, a] of moves.entries()) {
        const row = await step(a)
        assert.ok('point' in row)
        const p = row.point
        token = row.token
        ticks += p.ticks
        assert.equal(token.decision, i + 1)
        assert.equal(p.atUs, Math.round((ticks * 1e6) / 60))
        assert.equal(p.observation.length, 1694)
        assert.equal(p.mask.some(Boolean), i !== 3)
        assert.equal(p.reason, i < 3 ? 'decision' : seed === 102 ? 'victory' : 'defeat')
        if (expected) assert.equal(p.reward, expected[i])
        if (i === 3) {
          assert.equal(p.observation[13], 1)
          assert.ok(p.observation.slice(14).every((x) => x === 0))
          if (atUs) assert.equal(p.atUs, atUs)
          else {
            assert.equal(p.observation[7], 1)
            assert.equal(records[4].party.dawn.units.length, 7)
          }
        }
      }
      assert.equal((await step(0)).status, 'rejected')
      const restored = await reset()
      assert.ok('point' in restored)
      assert.deepEqual(restored.point, initial.point)
      assert.equal(records.at(-1)?.tailReset, true)
      assert.equal(restored.token.decision, 0)
      assert.equal((await step(moves[0])).status, 'rejected')
      token = restored.token
      const repeated = await step(moves[0])
      assert.ok('point' in repeated)
      assert.deepEqual(repeated.point, records[1].point)
    } finally {
      ok(await api.closeSession(session))
    }
  })
}
for (const failure of ['width', 'initial', 'time']) {
  test('P1-A/B unknown ' + failure + ' quarantines only the affected lease', async () => {
    let corrupt = true
    const api = registry(() => {
      const lease = createLease()
      return {
        ...lease,
        reset(seed) {
          const p = lease.reset(seed)
          if (corrupt && failure === 'width') p.observation.pop()
          if (corrupt && failure === 'initial') p.ticks = 1662
          return p
        },
        step(row) {
          const p = lease.step(row)
          if (corrupt) p.atUs = 0
          return p
        },
      }
    })
    for (const bad of [true, false]) {
      corrupt = bad
      const { session, tokens } = ok(api.openSession({ space, slots: ['A'] }))
      let row = ok(
        await api.resetBatch({ session, request: 1, rows: [{ token: tokens[0], seed: 47341 }] }),
      ).rows[0]
      if (failure === 'time')
        row = ok(
          await api.stepBatch({ session, request: 2, rows: [{ token: row.token, actions: [8] }] }),
        ).rows[0]
      assert.equal(row.status, bad ? 'unknown' : 'ready')
      if (bad)
        assert.equal(
          ok(await api.resetBatch({ session, request: 3, rows: [{ token: row.token, seed: 102 }] }))
            .rows[0].status,
          'rejected',
        )
      ok(await api.closeSession(session))
    }
  })
}
