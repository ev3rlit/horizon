import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { spells as s } from 'everlight-engine/gameplay'
import * as c from '@everlight/compose'

test('a machine reads the live grant, pays once and rejects malformed or unfunded jobs', () => {
  const stock = c.attributes('Stock', { Ore: { base: 5, min: 0 } })
  const job = s.ability('Forge', s.commit('Use', s.pay(s.cost('Ore', 3))))
  const forge = c.activation('Smith', 0)
  const input = c.read('input')
  const rules = c.decision(
    'produce',
    {
      parsed: c.choose(c.eq(input, 'batch'), input, null),
      invalid: 'unknown',
      price: forge.price('Ore'),
      reason: forge.denial('offline', { InsufficientResource: 'empty' }),
    },
    forge.cast(),
    c.increment('output'),
  )
  const factory = c.scenario({
    id: 'Factory',
    version: 1,
    schema: z.strictObject({ output: z.int() }),
    initial: { output: 0 },
    module: JSON.parse(JSON.stringify(rules)),
    content: {
      ...s.catalog(stock.definition, job),
      actors: [{ id: 'Smith', attributes: ['Stock'], grants: [job.id] }],
    },
  })
  const h = factory.open(undefined, 12)
  try {
    const { quote, make } = c.bindings(h.session, {
      quote: c.reader('quote'),
      make: c.sender('produce'),
    })
    assert.equal(quote('typo').reason, 'unknown')
    assert.ok(!make('typo'))
    assert.deepEqual(quote('batch'), { command: 'batch', price: 3, reason: null })
    assert.ok(make('batch'))
    assert.equal(quote('batch').reason, 'empty')
    assert.ok(!make('batch'))
    assert.equal(h.api.actor('Smith').read('Ore'), 2)
    assert.equal(h.state.output, 1)
  } finally {
    h.run.dispose()
  }
})

test('a network can remove one supplier after a link changes without removing its peer', () => {
  const unit = c.attributes('Unit', { Capacity: 0 })
  const boost = s.effect('Boost', s.permanent(), s.change('Capacity', 4), s.grantTag('Grid.Active'))
  const nodes = c.state('nodes')
  const row = z.strictObject({ id: z.int(), supplier: z.boolean(), zone: z.int() })
  const link = c.effectRelation({
    sources: nodes,
    targets: nodes,
    source: (r) => c.get(r, 'supplier'),
    target: (r) => c.not(c.get(r, 'supplier')),
    matches: (a, b) => c.eq(c.get(a, 'zone'), c.get(b, 'zone')),
    effect: () => boost.id,
    tag: 'Grid.Active',
    as: 'peer',
  })
  const node = c.read('node')
  const fields = c.refs(row, 'node')
  const network = c.scenario({
    id: 'Network',
    version: 1,
    schema: z.strictObject({ nodes: z.array(row) }),
    initial: { nodes: [] },
    content: s.catalog(unit.definition, boost),
    module: c.compose(
      c.command(
        'add',
        true,
        ...unit.spawn('owner', { Capacity: 1 }),
        c.bind('node', c.fields({ id: c.read('owner'), supplier: c.read('input'), zone: 1 })),
        c.insert('nodes', node),
        link.receive(node),
        link.attach(node),
      ),
      c.command(
        'move',
        true,
        c.bind('node', c.get(nodes, 0)),
        c.patch('nodes', node, { zone: c.add(fields.zone, 1) }),
        link.detach(node),
        link.attach(node),
      ),
    ),
  })
  const h = network.open(undefined, 1)
  try {
    for (const supplier of [true, false, true]) assert.ok(h.session.command('add', supplier))
    const receiver = h.actor(h.state.nodes[1].id)
    assert.equal(receiver.read('Capacity'), 9)
    assert.ok(h.session.command('move'))
    assert.equal(receiver.read('Capacity'), 5)
  } finally {
    h.run.dispose()
  }
})

test('forecasts advance both forks once and release them on a failed comparison', () => {
  const released = []
  const open = () => ({
    n: 0,
    tick() {
      this.n++
    },
    run: {
      dispose() {
        released.push(true)
      },
    },
  })
  assert.throws(
    () =>
      c.forecast(
        open,
        2,
        (b) => b.n++,
        (trial, compare) => {
          trial.n = 4
          const baseline = compare()
          assert.deepEqual([trial.n, baseline.n], [7, 3])
          compare()
        },
      ),
    /Already compared/,
  )
  assert.equal(released.length, 2)
  assert.throws(() => c.forecast(open, -1), /Invalid forecast/)
  assert.deepEqual(
    c.paired([{ id: 3 }, { id: 2 }], [{ id: 2, n: 9 }], (a, b) => [a.id, b.n]),
    [[2, 9]],
  )
})
