import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import Ajv from 'ajv'
import * as cpu from '../reference/model.mjs'
import { choose, quotas, handoff, reply } from './oracle.mjs'
import { jobs, candidates, decode } from './plan.mjs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const fixture = JSON.parse(read('cases.json'))
const matrix = JSON.parse(read('matrix.json'))
const parse = new Ajv({ strict: true }).compile(JSON.parse(read('policy.schema.json')))
const wrap = (...parts) => ({ kind: 'execution.policy', version: 1, rules: cpu.compose(...parts) })
const registry = new Map([
  [
    'studio.workload@1',
    ({ available, units }, { grain }) => Math.min(available, Math.ceil(units / grain)),
  ],
])

test('portable DSL shape, static duplicates and rejected capabilities', () => {
  const policy = wrap(
    cpu.reserve(2),
    cpu.algorithm('studio.workload', 1, { grain: 1024 }),
    cpu.balance(),
  )
  assert(parse(policy))
  const example = (name) =>
    JSON.parse(read('../' + name + '.ko.md').match(/```json\n([\s\S]*?)\n```/)[1])
  assert.deepEqual(example('contract'), policy)
  assert.deepEqual(example('proposal'), policy.rules)
  assert(parse(wrap()))
  assert(parse(wrap(cpu.defaults)))
  assert.deepEqual(JSON.parse(JSON.stringify(policy)), policy)
  for (const x of [
    { ...policy, maxWorkers: 2 },
    { ...policy, version: 2 },
    wrap(cpu.fixed(0)),
    wrap(cpu.fixed(17)),
    wrap(cpu.scale(NaN)),
    wrap(cpu.scale(1.01)),
    wrap(cpu.reserve(-1)),
    wrap(cpu.limit(2.5)),
    wrap({ op: 'pool' }),
    wrap(cpu.algorithm('studio.workload', 0, {})),
    wrap(cpu.algorithm('bad id', 1, {})),
    wrap(cpu.algorithm('studio.workload', 1, { grain: () => 1 })),
    wrap({ op: 'fixed', count: 2, pool: 4 }),
  ]) {
    assert.equal(parse(x), false)
  }
  for (const rules of [
    [cpu.serial(), cpu.parallel()],
    [cpu.throughput(), cpu.lowLatency()],
    [cpu.balance(), cpu.balance()],
  ]) {
    assert.throws(
      () => cpu.resolve({ logical: 5, groups: 4 }, [{ name: 'plan', policy: rules }]),
      /conflict/,
    )
  }
})

for (const c of fixture.allocation)
  test(c.id + ' joint allocation and charge', () => {
    const before = structuredClone(c)
    const run = () => choose(c.nominal, c.live, c.jobs, registry)
    if (c.reject) assert.throws(run, (e) => e.message === c.reject)
    else {
      const rows = run()
      assert.deepEqual(
        rows.map((r) => r.width),
        c.widths,
      )
      for (const k of ['maximum', 'available', 'reasons'])
        if (c[k])
          assert.deepEqual(
            rows.map((r) => r[k === 'reasons' ? 'reason' : k]),
            c[k],
          )
    }
    assert.deepEqual(c, before)
  })

test('all two-job automatic partitions obey slot, byte, ancestor and minimum-width constraints', () => {
  for (let n = 0; n <= 16; n++)
    for (let a = 0; a <= 16; a++)
      for (let b = 0; b <= 16; b++) {
        const jobs = [a, b].map((limit, i) => ({
          mode: 'adaptive',
          path: ['shared'],
          limit,
          cost: Array.from({ length: limit + 1 }, (_, k) => k * (i + 1)),
        }))
        const budget = { slots: n, bytes: 14, scopes: { shared: 12 } }
        const [x, y] = quotas(budget, jobs)
        assert(x + y <= Math.min(n, 12) && x + 2 * y <= 14 && x <= a && y <= b && x !== 1 && y !== 1)
        const room = Math.min(n, 12) - x - y
        for (const [used, limit, cost] of [
          [x, a, 1],
          [y, b, 2],
        ]) {
          const extra = used === 0 ? 2 : 1
          assert(used + extra > limit || extra > room || x + 2 * y + cost * extra > 14)
        }
      }
})

test('history transitions and ordinal maps stay compatible with 01', () => {
  for (const c of fixture.history) {
    const ctx = cpu.resolve({ logical: 17, groups: c.capacity })
    let history = {}
    for (const [i, x] of c.costs.entries()) {
      const decision = cpu.decide(ctx, history)
      assert.equal(decision.width, c.widths[i])
      history = cpu.observe(history, decision, x)
    }
    assert.equal(cpu.decide(ctx, history).width, c.next)
  }
  for (const row of fixture.placement)
    for (const op of ['roundRobin', 'balance'])
      assert.deepEqual(cpu.assign(row.weights, row.width, cpu[op]()), row[op])
})
test('all 220 opening intervals of 01 replay with the new single-open quota rule', () => {
  const [header, ...lines] = read('../01/sessions.tsv').trim().split('\n')
  const histories = new Map()
  assert.equal(lines.length, 220)
  for (const line of lines) {
    const r = Object.fromEntries(header.split('\t').map((k, i) => [k, line.split('\t')[i]]))
    const key = [r.host, r.case, r.side].join('-')
    const base = r.case === 'E2' ? 9 : 4
    const cap = { slots: base, bytes: 1024, scopes: {} }
    const history = histories.get(key) ?? {}
    const rule = { S: 'serial', F2: 'fixed', D: 'adaptive', T: 'adaptive', R: 'fixed', B: 'fixed' }[
      r.policy
    ]
    const item = { mode: rule, count: 2, limit: r.case === 'E2' ? 17 : r.case === 'E3' ? 4 : 6, history }
    const [d] = choose(cap, cap, [item])
    const widths = [d.width]
    // E6 in 01 deliberately opened the world first, then the independent batch.
    if (r.case === 'E6')
      widths.push(choose(cap, { ...cap, slots: base - d.width }, [{ ...item, limit: 4 }])[0].width)
    assert.equal(widths.join('+'), r.workers)
    const state = cpu.observe(history, d, r.scoreUs === '-' ? null : Number(r.scoreUs))
    assert.equal(String(state.winner ?? '-'), r.winner)
    histories.set(key, state)
  }
})
test('handoff requires a clean acknowledged generation in the same host and deployment', () => {
  const idle = {
    state: 'idle',
    ack: true,
    drained: true,
    reusable: true,
    key: 'host1:app1:execution',
    deadline: 30000,
    lease: 3,
    generation: 9,
  }
  const next = { lease: 4, generation: 10, now: 29999, key: idle.key }
  assert.equal(handoff(idle, next), 'hello')
  for (const change of [
    { ack: false },
    { drained: false },
    { reusable: false },
    { failed: true },
    { tainted: true },
    { closing: true },
    { borrowed: true },
    { key: 'host2:app1:execution' },
  ])
    assert.equal(handoff({ ...idle, ...change }, next), 'retire')
  assert.equal(handoff(idle, { ...next, now: 30000 }), 'retire')
  for (const [state, expected] of Object.entries({
    owned: 'busy',
    empty: 'launch',
    retiring: 'wait',
    fenced: 'reject',
  }))
    assert.equal(handoff({ ...idle, state }, next), expected)
  for (const change of [{ generation: 9 }, { lease: 3 }])
    assert.throws(() => handoff(idle, { ...next, ...change }), /generation/)
})
test('a late higher request number of the old lease cannot satisfy a new hello', () => {
  const active = {
    slot: 1,
    kind: 'execution',
    generation: 4,
    lease: 3,
    session: 3,
    request: 1,
    phase: 'hello',
  }
  assert.equal(reply(active, active), 'accept')
  assert.equal(reply(active, { ...active, generation: 3, lease: 2, session: 2, request: 99 }), 'stale')
  assert.equal(reply({ ...active, request: 3 }, active), 'stale')
  for (const d of [{ slot: 0 }, { session: 2 }, { generation: 5 }, { phase: 'run' }, { request: 3 }])
    assert.equal(reply(active, { ...active, ...d }), 'reject')
})
test('04 exhausts the existing maximum only after both variants, 05 stays unselected', () => {
  const list = jobs(),
    limits = matrix.persistent
  assert.equal(list.length, limits.baseline)
  assert.equal(new Set(list.map((x) => JSON.stringify(x))).size, 168)
  for (const { id, input, settings, first, order, repeat } of list) {
    assert.equal(order, ['AB', 'BA', 'BA', 'AB'][repeat - 1])
    if (id === 'E2') {
      assert.equal(settings.villages, Number(input))
      assert.equal(settings.limit, input === '17' ? undefined : 4)
    }
    if (id === 'E3') assert.equal(settings.grid ** 2 * settings.owners, settings.units)
    if (id === 'E4') {
      assert.equal(settings.phase * settings.weights.length, settings.opens)
      assert.deepEqual(settings.weights, [
        matrix.weights.equal,
        matrix.weights.skew,
        matrix.weights.equal,
      ])
    }
    if (id === 'E5') assert.deepEqual(settings.weights, matrix.weights[input])
    if (id === 'E6') assert.equal(first, repeat % 2 ? 'world' : 'batch')
  }
  assert.equal(
    limits.extra,
    limits.variants * limits.contrastsPerVariant * matrix.orders.length * matrix.hosts.length,
  )
  assert.equal(limits.baseline + limits.extra, 184)
  assert.equal(limits.total, 184)
  const c = candidates()
  assert.deepEqual(
    Object.values(c).map((xs) => xs.length),
    [13, 94, 119],
  )
  const size = c.worlds.length * c.fields.length * c.skew.length
  assert.throws(() => decode(size), /seed/)
  assert.throws(() => decode(-1), /seed/)
  assert.equal(
    matrix.verify.pairs,
    matrix.verify.experiments.length * matrix.orders.length * matrix.hosts.length,
  )
})
