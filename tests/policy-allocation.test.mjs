import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { allocate, placement } from '../packages/engine/src/execution/policy-allocation.ts'
import { adaptive, Histories, Observation } from '../packages/engine/src/execution/policy-history.ts'
import { select } from '../packages/engine/src/execution/policy-admission.ts'
import { makeRegistry, register } from '../packages/engine/src/cpu/policy.ts'
import { z } from 'zod'
const fixtures = JSON.parse(
  readFileSync(new URL('../docs/features/execution-policy/02/cases.json', import.meta.url)),
)
const registry = makeRegistry([
  register(
    'studio.workload',
    1,
    z.strictObject({ grain: z.int().positive() }),
    ({ units, available }, { grain }) => Math.min(available, Math.ceil(units / grain)),
  ),
])
const budget = (b) => ({ ...b, scopes: new Map(Object.entries(b.scopes)) })
for (const c of fixtures.allocation)
  test(c.id + ' product reservation', () => {
    const work = c.jobs.map((j) => ({ path: [], cost: Array(j.limit + 1).fill(0), ...j }))
    function decide() {
      const cap = allocate(budget(c.nominal), work)
      const free = allocate(budget(c.live), work, cap)
      if (c.maximum) assert.deepEqual(cap, c.maximum)
      if (c.available) assert.deepEqual(free, c.available)
      const choices = work.map((j, i) =>
        select(
          j.rule ?? { op: j.mode, count: j.count },
          j,
          cap[i],
          free[i],
          { peek: () => j.history },
          'key',
          registry,
        ),
      )
      if (c.reasons)
        assert.deepEqual(
          choices.map((d) => d.reason),
          c.reasons,
        )
      assert.deepEqual(
        choices.map((d) => d.width),
        c.widths,
      )
    }
    if (c.reject) assert.throws(decide, (e) => e.data?.code === c.reject)
    else decide()
  })
test('4913 small automatic budgets never exceed an ancestor, memory or available slots', () => {
  for (let n = 0; n <= 16; n++)
    for (let a = 0; a <= 16; a++)
      for (let b = 0; b <= 16; b++) {
        const work = [a, b].map((limit, i) => ({
          mode: 'adaptive',
          limit,
          path: ['parent'],
          cost: Array.from({ length: limit + 1 }, (_, k) => k * (i + 1)),
        }))
        const [x, y] = allocate({ slots: n, bytes: 14, scopes: new Map([['parent', 12]]) }, work)
        assert(x <= a && y <= b && x + y <= Math.min(n, 12) && x + 2 * y <= 14 && x !== 1 && y !== 1)
        for (const [v, cap, bytes] of [
          [x, a, 1],
          [y, b, 2],
        ]) {
          const increment = v === 0 ? 2 : 1
          assert(
            v + increment > cap ||
              x + y + increment > Math.min(n, 12) ||
              x + 2 * y + increment * bytes > 14,
          )
        }
      }
})
for (const c of fixtures.history)
  test(c.id + ' adaptive sequence', () => {
    const h = new Histories()
    const choose = () => adaptive(c.capacity, c.capacity, h.peek('a'))
    for (const [i, cost] of c.costs.entries()) {
      const d = choose()
      assert.equal(d.width, c.widths[i])
      const first = h.begin('a', d),
        second = h.begin('a', d)
      assert.equal(second.view().learning, 'concurrent')
      second.finish(1)
      first.finish(cost)
    }
    assert.equal(choose().width, c.next)
  })
test('bounded observations exclude idle gaps and overlapping durations', () => {
  const t = new Observation(false, 1)
  const a = t.enter(0),
    b = t.enter(5)
  a(true, 10)
  b(true, 15)
  t.enter(500)(false, 504)
  assert.equal(t.cost(), 10000)
  const q = new Observation(true, 1)
  for (let i = 0; i < 5000; i++) q.enter(0)(true, i < 904 ? 100 : 2)
  assert.equal(q.cost(), 2000)
  const h = new Histories()
  const choice = adaptive(4, 4)
  const writers = Array.from({ length: 256 }, (_, i) => h.begin(String(i), choice))
  assert.equal(h.begin('excess', choice).view().learning, 'full')
  writers[1].finish(0, 'failure')
  assert.equal(h.begin('excess', choice).view().learning, 'pending')
  assert.equal(h.peek('1'), undefined)
  assert(h.peek('0'))
  for (const row of fixtures.placement)
    for (const mode of ['roundRobin', 'balance'])
      assert.deepEqual(placement(row.weights, row.width, mode === 'balance'), row[mode])
})
test('replay the 220 original decisions using the product allocator without timing any work', () => {
  const [header, ...rows] = readFileSync(
    new URL('../docs/features/execution-policy/01/sessions.tsv', import.meta.url),
    'utf8',
  )
    .trim()
    .split('\n')
  assert.equal(rows.length, 220)
  const histories = new Histories()
  for (const line of rows) {
    const cells = line.split('\t')
    const r = Object.fromEntries(header.split('\t').map((k, i) => [k, cells[i]]))
    const slots = r.case === 'E2' ? 9 : 4
    const key = [r.host, r.case, r.side].join('/')
    const mode = { S: 'serial', F2: 'fixed', R: 'fixed', B: 'fixed', D: 'adaptive', T: 'adaptive' }[
      r.policy
    ]
    const q = { mode, limit: slots, path: [], cost: Array(slots + 1).fill(0), count: 2 }
    const pick = (n) => {
      const [f] = allocate({ slots: n, bytes: 1024, scopes: new Map() }, [q])
      return select({ op: mode, count: 2 }, q, slots, f, histories, key, registry)
    }
    const primary = pick(slots)
    const choices = [primary]
    if (r.case === 'E6') choices.push(pick(slots - primary.width))
    assert.equal(choices.map((d) => d.width).join('+'), r.workers)
    assert.equal(choices.map((d) => d.reason).join('+'), r.reason)
    const writer = histories.begin(key, primary)
    writer.finish(Number(r.scoreUs))
    assert.equal(String(writer.view().winner ?? '-'), r.winner)
  }
})
