import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { compileGame, records, rows } from 'everlight-engine/composition'
import {
  constants,
  data,
  series,
  due,
  stage,
  read,
  state,
  increment,
  bind,
  compose,
  lower,
  batch,
  where,
  project,
  sorted,
  checks,
  crosses,
  when,
  lte,
  speculate,
} from '@everlight/compose'

test('simultaneous deliveries survive reload, then all partners share the same opening balance', () => {
  const ledger = rows.rules(
    records(
      'Ledger',
      1,
      z.strictObject({
        cursor: z.int(),
        balance: z.int(),
        paid: z.int(),
        alerts: z.int(),
      }),
    ),
  )
  const deliveries = [...series(2, 0, 0, { amount: 2 }), ...series(1, 1000, 0, { amount: 3 })]
  const entries = sorted(data('deliveries'), 'parcel', read('parcel.at'))
  const active = where(data('partners'), 'p', read('p.active'))
  const module = compose(
    constants({ deliveries, partners: [{ active: true }, { active: false }, { active: true }] }),
    stage(
      'before',
      'Receive',
      ...due(
        entries,
        { cursor: 'cursor', now: read('tick'), as: 'delivery' },
        increment('balance', read('delivery.amount')),
      ),
    ),
    batch(
      'after',
      'Pay',
      'allocations',
      project(active, 'partner', { amount: state('balance') }),
      'share',
      bind('before', state('paid')),
      increment('paid', read('share.amount')),
      increment('balance', -1),
      when(crosses(read('before'), state('paid'), 10), [increment('alerts')]),
    ),
    checks({ cursor: lte(state('cursor'), 3) }),
  )
  const program = lower(JSON.parse(JSON.stringify(module)), { interval: 1000, active: true })
  const plan = compileGame(ledger.declare({ cursor: 0, balance: 0, paid: 0, alerts: 0 }, program), {
    processors: [ledger],
  })
  const run = plan.create()
  try {
    run.advanceToTick(1000)
    assert.deepEqual(run.processor(ledger).state, { cursor: 2, balance: 2, paid: 8, alerts: 0 })
    const save = run.snapshot()
    speculate(
      () => ({ run: plan.restore(save) }),
      (fork) => {
        const branch = fork().run
        branch.advanceToTick(2000)
        assert.deepEqual(branch.processor(ledger).state, { cursor: 3, balance: 3, paid: 18, alerts: 1 })
        assert.deepEqual(run.snapshot(), save)
        run.advanceToTick(2000)
        assert.deepEqual(run.snapshot(), branch.snapshot())
      },
    )
  } finally {
    run.dispose()
  }
})
test('failed speculation cleans up both copies and bad series and bindings fail early', () => {
  let count = 0
  assert.throws(
    () =>
      speculate(
        () => ({ run: { dispose: () => count++ } }),
        (fork) => {
          fork()
          fork()
          throw Error('cancel')
        },
      ),
    /cancel/,
  )
  assert.equal(count, 2)
  assert.throws(() => series(2, 0, -1, {}))
  assert.throws(() => series(2, 0, 1, { at: 1 }))
  assert.throws(() => due(data('orders'), { cursor: 'i', as: 'schedule', now: 0 }))
})
