import assert from 'node:assert/strict'
import test from 'node:test'
import * as field from 'everlight-engine/field'
import * as execution from 'everlight-engine/execution'
import * as worlds from 'everlight-engine/worlds'
import {
  advance,
  authority,
  balances,
  data,
  event,
  exchanges,
  fails,
  grams,
  ids,
  owner,
  replay,
  scope,
  setup,
  take,
} from './transfer-fixture'

test('A0.5 public exchange compiles, serializes and links a custom rule through an existing world', () => {
  const domain = { space: 'Room', axes: 'xyz', unit: 'm', clock: 'sim', boundary: 'reject' } as const
  const value = { shape: 'scalar', quantity: 'mass', unit: 'kg', support: 'cellTotal' } as const
  const fields = [
    field.define('groundA', { owner, domain: { ...domain, axes: 'xz' }, value }),
    field.define('airA', { owner, domain, value }),
    field.define('contact', {
      owner: 'physics',
      domain,
      value: { shape: 'scalar', quantity: 'impulse', unit: 'N*s', support: 'point' },
    }),
  ]
  const lift = field.exchange('lift', {
    owner,
    clock: 'sim',
    from: 'groundA',
    to: 'airA',
    input: 'contact',
    rule: 'dust.lift@1',
    quantity: 'mass',
    unit: 'kg',
    preserve: ['mass', 'component', 'history'],
    boundary: 'closed',
    timing: 'window',
  })
  const document = take(field.compile({ fields, outputs: {}, exchanges: [lift] })).document
  const program = take(field.compile(JSON.parse(JSON.stringify(document))))
  const binding: field.TransferBinding = {
    owner,
    scope,
    rules: {
      'dust.lift@1': ({ amount, unit }, available) => {
        assert.equal(unit, 'N*s')
        return Math.min(available, amount / 10)
      },
    },
    resources: {
      producerHz: 10,
      consumerHz: 10,
      produce: () => [event({ amount: 1, unit: 'N*s', toUs: 100000 })],
    },
  }
  fails(program.link({ ...binding, rules: {} }), 'field.rule')
  fails(program.link({ ...binding, owner: 'weather' }), 'field.writer')
  const wrong = take(
    program.link({
      ...binding,
      resources: {
        ...binding.resources,
        produce: () => [event({ amount: 1, unit: 'kg', toUs: 100000 })],
      },
      rules: { 'dust.lift@1': () => 1 },
    }),
  )
  const linked = take(program.link(binding))
  const plan = take(
    execution.compileExecution(
      {
        version: 1,
        sources: {},
        maps: {},
        root: {
          kind: 'group',
          id: 'sand',
          pause: 'inherit',
          inputs: {},
          outputs: {},
          children: linked.units,
        },
      },
      linked.registry,
    ),
  )
  const state = field.inventory(
    owner,
    ids.slice(0, 2).map((id, i) => ({ id, component: 'sand', unit: 'kg', amount: i === 0 ? 1 : 0 })),
  )
  const world = take(
    worlds.openExecutionWorld(plan, { scope, state, schema: linked.schema, work: linked.work }),
  )
  const bad = take(
    worlds.openExecutionWorld(plan, { scope, state, schema: wrong.schema, work: wrong.work }),
  )
  const previous = bad.read()
  const failed = take(bad.advance({ seq: 1, clock: 'sim', through: 100000 })).notices[0].receipt
  assert.equal(failed.status, 'failed')
  if (failed.status === 'failed') assert.equal(failed.error.code, 'field.unit')
  assert.deepEqual(bad.read(), previous)
  advance(world, 1, 100000)
  assert.deepEqual(
    world.read().state.balances.map((b) => b.amount),
    [0.9, 0.1],
  )
})

test('A2.2 replay preserves exact spatial ownership and causal history across a new generation', () => {
  const live = setup().open()
  const times: number[] = data.sand.replayMs
  assert.deepEqual(grams(live.read().state), data.sand.statesG[0])
  for (let i = 1; i <= 2; i++) {
    advance(live, i, times[i] * 1000)
    assert.deepEqual(grams(live.read().state), data.sand.statesG[i])
  }
  const snapshot = JSON.parse(JSON.stringify(take(live.snapshot())))
  const resumed = setup({ ...scope, generation: 2 }).open(snapshot)
  for (let i = 3; i < times.length; i++) {
    for (const w of [live, resumed]) {
      const r = advance(w, i, times[i] * 1000)
      const state = w.read().state
      assert.deepEqual(grams(state), data.sand.statesG[i])
      assert.equal(state.revision, 3)
      assert.deepEqual(state.receipts[0].input.history, ['contact:12'])
      assert.equal(
        r.notices.flatMap((n) => n.outputs).filter((x) => x.source.at(-1) === 'applied').length,
        i === 3 ? 1 : 0,
      )
    }
    assert.deepEqual(resumed.read().state, live.read().state)
  }
  assert.deepEqual(grams(snapshot.state), data.sand.statesG[2])
})

test('A2.3 checks all reservations against the opening stock and rejects the whole turn', () => {
  const s = balances(500)
  const first = event({ amount: 400 })
  const over = [first, event({ amount: 400, sequence: 2 })]
  fails(field.transfer(s, over, exchanges, authority), 'field.balance')
  const spend = event({ exchange: 'move', sequence: 2, amount: 250 })
  fails(field.transfer(s, [first, spend], exchanges, authority), 'field.balance')
  const w = setup(scope, () => over, 20, 20, s).open()
  const before = w.read()
  const report = take(w.advance({ seq: 1, clock: 'sim', through: 50000 }))
  const failed = report.notices[0].receipt
  assert.equal(failed.status, 'failed')
  if (failed.status === 'failed') assert.equal(failed.error.code, 'field.balance')
  assert.deepEqual(report.notices[0].outputs, [])
  assert.deepEqual(w.read(), before)
  // Reject a candidate after both amounts were calculated but before the receiver can publish.
  const { execution, program } = setup()
  const schema = field.transferStateSchema.refine((state) => state.balances[1].amount === 0)
  const receiver = take(worlds.openExecutionWorld(execution, { ...program, schema }))
  const prior = receiver.read()
  const failure = take(receiver.advance({ seq: 1, clock: 'sim', through: 50000 })).notices[0]
  assert.equal(failure.receipt.status, 'failed')
  assert.deepEqual(failure.outputs, [])
  assert.deepEqual(receiver.read(), prior)
})

test('A2.4 windowOf includes the final boundary event and restores pending bodies', () => {
  for (const [index, hz] of (data.rates.consumerHz as number[]).entries()) {
    const produce: field.TransferBinding['resources']['produce'] = (s, j) => {
      const sequence = data.rates.atUs.indexOf(j.ticket.at) + 1
      assert.ok(sequence > 0)
      return [
        event({
          scope: j.ticket.scope,
          sequence,
          baseRevision: s.revision,
          fromUs: data.rates.atUs[sequence - 2] ?? 0,
          toUs: j.ticket.at,
          amount: data.rates.perEventG,
        }),
      ]
    }
    const initial = setup(scope, produce, 60, hz)
    const w = initial.open()
    advance(w, 1, 50000)
    const half = w.read().state
    assert.equal(half.pending.length, data.rates.pendingAt50000[index])
    const resumed = setup({ ...scope, generation: 2 }, produce, 60, hz).open(take(w.snapshot()))
    const one = initial.open()
    advance(one, 1, 100000)
    for (const other of [w, resumed]) {
      advance(other, 2, 100000)
      assert.deepEqual(other.read().state, one.read().state)
    }
    const end = one.read().state
    assert.equal(grams(end)[1], data.rates.expectedTotalG)
    assert.equal(end.pending.length, 0)
    const sizes = Array.from(
      { length: end.revision },
      (_, i) => end.receipts.filter((r) => r.revision === i + 1).length,
    )
    assert.deepEqual(sizes, data.rates.expectedBatchSizes[index])
    assert.deepEqual(
      end.receipts.map((r) => r.input.toUs),
      data.rates.atUs,
    )
  }
  fails(
    field.linkTransfers([exchanges[0], { ...exchanges[1], clock: 'foreign' }], {
      ...authority,
      resources: { producerHz: 60, consumerHz: 20, produce: replay },
    }),
    'execution.clock',
  )
})

test('A2.4 only retries may refer to a closed window after restore and clocks cannot mix', () => {
  const state = balances()
  assert.ok(Object.isFrozen(state.balances[0]))
  const foreign = { ...exchanges[0], clock: 'wall', id: 'foreign' }
  fails(
    field.transfer(
      state,
      [event(), event({ exchange: 'foreign', clock: 'wall', sequence: 2 })],
      [...exchanges, foreign],
      authority,
    ),
    'execution.clock',
  )
  const produce: field.TransferBinding['resources']['produce'] = (s, j) => [
    event({ scope: j.ticket.scope, baseRevision: s.revision, sequence: s.revision + 1 }),
  ]
  const w = setup(scope, produce).open()
  advance(w, 1, 50000)
  const resumed = setup({ ...scope, generation: 2 }, produce).open(take(w.snapshot()))
  const baseline = resumed.read()
  assert.ok(Object.isFrozen(baseline.state.receipts[0].input))
  const receipt = take(resumed.advance({ seq: 2, clock: 'sim', through: 100000 })).notices[0].receipt
  assert.equal(receipt.status, 'failed')
  if (receipt.status === 'failed') assert.equal(receipt.error.code, 'field.stale')
  assert.deepEqual(resumed.read(), baseline)
  assert.deepEqual(grams(resumed.read().state), [900, 100, 0, 0])
})

test('A2.5 identity precedes revision checks, but never bypasses generation, origin, owner or component', () => {
  const s = balances()
  const run = (state: field.TransferState, i: field.TransferInput) =>
    field.transfer(state, [i], exchanges, authority)
  const send = event({ action: 'send' })
  const pending = take(run(s, send)).state
  assert.deepEqual(grams(pending), [900, 0, 0, 0])
  assert.equal(pending.inTransit[0].amount, 100)
  assert.equal(take(run(pending, send)).receipts[0].duplicate, true)
  fails(run(pending, { ...send, history: ['other'] }), 'field.conflict')
  fails(run(pending, { ...send, scope: { ...scope, generation: 2 } }), 'field.authority')
  fails(run(s, { ...send, sequence: 2 }), 'field.conflict')
  fails(run(s, { ...send, baseRevision: 1 }), 'field.stale')
  fails(run(s, { ...send, component: 'water' }), 'field.missing')
  fails(
    field.transfer(pending, [send], exchanges, { ...authority, owner: 'physics' }),
    'field.authority',
  )
  const flight = { origin: send.origin, sequence: 1 }
  fails(field.confirmTransfers(pending, flight, 1), 'field.conflict')
  const receive = event({
    action: 'accept',
    sequence: 2,
    baseRevision: 1,
    flight,
    fromUs: 50000,
    toUs: 100000,
  })
  fails(run(pending, { ...receive, amount: 99 }), 'field.conflict')
  assert.deepEqual(grams(take(run(pending, { ...receive, action: 'cancel' })).state), [1000, 0, 0, 0])
  const complete = take(run(JSON.parse(JSON.stringify(pending)), receive)).state
  assert.deepEqual(grams(complete), [900, 100, 0, 0])
  assert.equal(complete.inTransit.length, 0)
  assert.equal(take(run(complete, receive)).receipts[0].duplicate, true)
  fails(run(complete, { ...receive, sequence: 3, baseRevision: 2 }), 'field.conflict')
  const end = { origin: send.origin, sequence: 2 }
  fails(field.confirmTransfers(complete, end, 1), 'field.conflict')
  const compact = take(field.confirmTransfers(complete, end, 2))
  assert.equal(compact.receipts.length, 0)
  fails(run(compact, send), 'field.expiredReceipt')
  assert.equal(take(run(compact, event({ sequence: 3, baseRevision: 2 }))).state.revision, 3)
})

test('A4.1 two clocks with identical tile IDs and different world scopes stay isolated for 600 ticks', () => {
  const east = setup().open(),
    west = setup({ id: 'west', generation: 1 }).open()
  const before = take(west.snapshot())
  advance(east, 1, 30000000)
  assert.equal(east.read().tick, 600)
  assert.deepEqual(take(west.snapshot()), before)
  const wrong = setup({ id: 'west', generation: 2 })
  fails(
    worlds.openExecutionWorld(wrong.execution, wrong.program, take(east.snapshot())),
    'world.generation',
  )
  assert.deepEqual(
    west.read().state.balances.map((b) => b.id),
    ids,
  )
  assert.equal(west.read().state.owner, owner)
})
