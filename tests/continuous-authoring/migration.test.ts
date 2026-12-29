import assert from 'node:assert/strict'
import test from 'node:test'
import {
  openAuthoring,
  openTimedEffects,
  type Participant,
  type Values,
  type TimedEffectSource,
  type EffectMigration,
} from 'everlight-engine/live'

const input: TimedEffectSource = {
  clock: { id: 'c1', hz: 60 },
  tick: 120,
  expiresAt: 180,
  target: 'e1',
  value: 10,
  stacks: 2,
  cost: 4,
  effects: [
    { id: 'q1', at: 150, delta: 2 },
    { id: 'q2', at: 150, delta: 3 },
  ],
}
const values = { schema: 'v1', target: 'e1', clock: 'c1', hz: 60 }
const fields = { version: 'schema', target: 'target', clock: 'clock', hz: 'hz' }
const mapping: EffectMigration = { ...fields, mapping: 'remainingTicks' }

function open(changes: Values, binding: EffectMigration = mapping, extra: Participant[] = []) {
  const effects = openTimedEffects(input, binding)
  const doc = openAuthoring({ values, participants: [effects, ...extra] })
  const b = doc.branch('B')
  b.edit(changes)
  const approval = doc.approve(doc.review(b, Object.keys(changes)))
  return { doc, effects, approval }
}

test('P2-04 · migrate absolute time to remaining ticks and deliver the ledger exactly once', (t) => {
  const { doc, effects, approval } = open({ schema: 'v2' })
  t.after(doc.close)
  assert.equal(doc.apply(approval).status, 'applied')
  const before = effects.read()
  assert.ok(before.version === 'v2')
  assert.deepEqual(
    [before.tick, before.remaining, before.expiresAt, before.target, before.stacks, before.cost],
    [120, 60, 180, 'e1', 2, 4],
  )
  assert.deepEqual(effects.advance(149), { applied: [], expiredNow: false })
  assert.equal(effects.read().value, 10)
  assert.deepEqual(effects.advance(150), { applied: ['q1', 'q2'], expiredNow: false })
  assert.equal(effects.read().value, 15)
  assert.equal(doc.apply(approval).revision, 1)
  assert.deepEqual(effects.advance(150).applied, [])
  assert.equal(doc.undo().reason, 'authoring.effectMapping')
  assert.equal(effects.advance(179).expiredNow, false)
  assert.equal(effects.advance(180).expiredNow, true)
  assert.equal(effects.advance(181).expiredNow, false)
  const after = effects.read()
  assert.ok(after.version === 'v2')
  assert.equal(after.remaining, 0)
  assert.equal(after.value, 15)
  assert.equal(after.cost, 4)
})

test('P2-04 · unsupported migration, changed birth or clock and failed peer leave v1 running', (t) => {
  const cases: [Values, EffectMigration, string, Participant[]?][] = [
    [{}, fields, 'authoring.effectMapping'],
    [{ target: 'e2' }, mapping, 'authoring.effectTarget'],
    [{ clock: 'c2' }, mapping, 'authoring.effectClock'],
    [{ hz: 30 }, mapping, 'authoring.effectClock'],
    [
      {},
      mapping,
      'rejected-host',
      [
        {
          prepare() {
            throw Error('rejected-host')
          },
        },
      ],
    ],
  ]
  for (const [patch, binding, reason, extra] of cases) {
    const { doc, effects, approval } = open({ schema: 'v2', ...patch }, binding, extra)
    t.after(doc.close)
    const previous = effects.read()
    assert.deepEqual(doc.apply(approval), { status: 'rejected', revision: 0, reason })
    assert.equal(effects.read(), previous)
    assert.equal(previous.version, 'v1')
    assert.deepEqual(doc.read().values, values)
    assert.deepEqual(effects.advance(180), { applied: ['q1', 'q2'], expiredNow: true })
    assert.equal(effects.read().value, 15)
  }
})

test('P2-04 · migrate at the commit tick, including intervening deliveries and cancellations', (t) => {
  const { doc, effects, approval } = open({ schema: 'v2' })
  t.after(doc.close)
  let check = 0
  const result = doc.apply(approval, () => {
    if (++check === 2) {
      assert.equal(effects.cancel('q1'), true)
      assert.deepEqual(effects.advance(150).applied, ['q2'])
    }
  })
  assert.equal(result.status, 'applied')
  const state = effects.read()
  assert.ok(state.version === 'v2')
  assert.equal(state.remaining, 30)
  assert.deepEqual(
    state.effects.map((e) => e.status),
    ['cancelled', 'consumed'],
  )
  assert.equal(state.value, 13)
  assert.equal(effects.cancel('q2'), false)
  assert.deepEqual(effects.advance(200), { applied: [], expiredNow: true })
  assert.equal(effects.read().value, 13)
})

test('P2-04 · drain overdue effects in the old clock and reject ambiguous ledgers', () => {
  const q = { id: 'q', at: 120, delta: 2 }
  const prior = openTimedEffects(
    {
      ...input,
      effects: [
        q,
        { id: 'spent', at: 119, delta: 40, status: 'consumed' },
        { id: 'cancelled', at: 119, delta: 30, status: 'cancelled' },
        { id: 'last', at: 180, delta: 3 },
      ],
    },
    mapping,
  )
  assert.equal(prior.read().value, 12)
  assert.throws(() => prior.advance(119), /effectTime/)
  assert.throws(() => prior.advance(180, { id: 'c2', hz: 60 }), /effectClock/)
  assert.deepEqual(prior.advance(180), { applied: ['last'], expiredNow: true })
  assert.equal(prior.read().value, 15)
  assert.throws(() => openTimedEffects({ ...input, effects: [q, q] }, mapping), /effectSchedule/)
  assert.throws(
    () => openTimedEffects({ ...input, effects: [{ ...q, at: 181 }] }, mapping),
    /effectSchedule/,
  )
  assert.throws(
    () => openTimedEffects({ ...input, effects: [{ ...q, at: 160, status: 'consumed' }] }, mapping),
    /effectFuture/,
  )
})
