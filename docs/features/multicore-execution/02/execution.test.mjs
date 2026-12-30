// Design witnesses only. The pool model below is an oracle, never a host implementation.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { frequency } from '../../../../packages/engine/src/composition/index.ts'
import { compileExecution } from '../../../../packages/engine/src/execution/index.ts'
import { issue, ok } from '../../../../packages/engine/src/result.ts'

const read = (path) => readFileSync(new URL(path, import.meta.url))
const policy = JSON.parse(read('./execution-acceptance.json'))
const gates = policy.gates
const world = JSON.parse(read('./acceptance.json'))
const median = (xs) => xs.toSorted((a, b) => a - b)[2]
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const percentile = (xs, p) => xs.toSorted((a, b) => a - b)[p - 1]

test('X0 · the two baselines remain distinct and the world inputs stay sealed', () => {
  assert.equal(
    createHash('sha256').update(read('./acceptance.json')).digest('hex'),
    policy.worldAcceptanceSha256,
  )
  assert.deepEqual(
    policy.measure.pairs.map((x) => x.toUpperCase()),
    world.pairs,
  )
  assert.equal(gates.p99, world.gates.p99)
  assert.equal(gates.regression, world.gates.regression)
  assert.equal(gates.p95, world.gates.largeP95)
  assert.equal(policy.measure.samples, 100)
  assert.equal(policy.limits.maxOutstandingPerClock, 1)
})

// Compute directly from elapsed arrays, independent of the study and its TSV checker.
test('X1 · candidates must clear both runs, including tail, single-worker and owner costs', () => {
  const passes = policy.evidence.map((folder) => {
    const eligible = []
    for (const host of ['node', 'web']) {
      const { meta, groups } = JSON.parse(
        gunzipSync(read('../01/execution/' + folder + '/execution-' + host + '.json.gz')),
      )
      assert.equal(meta.smoke, false)
      assert.equal(groups.length, 17)
      assert.equal(groups[0].cases.pendingJobs, 0)
      for (const g of groups.slice(1)) {
        if (g.count === 1) continue
        assert.deepEqual(
          g.rows.map((r) => r.order),
          policy.measure.pairs,
        )
        const throughput = g.test === 'E5'
        const metric = (r) => (throughput ? sum(r.elapsed) : percentile(r.elapsed, 95))
        const ratios = g.rows.map(({ a, b }) =>
          throughput ? metric(a) / metric(b) : metric(b) / metric(a),
        )
        const cost = (name, p) =>
          median(g.rows.map(({ a, b }) => percentile(b[name], p) / percentile(a[name], p)))
        const wins = ratios.filter((x) => (throughput ? x > 1 : x < 1)).length
        if (wins < gates.wins) continue
        if (g.test === 'E7') {
          if (
            median(ratios) > gates.mixedP95 ||
            ['terrain', 'world'].some((k) => cost(k, 95) > gates.regression)
          )
            continue
        } else {
          if (cost('elapsed', 99) > gates.p99) continue
          if (throughput ? median(ratios) < gates.throughput : median(ratios) > gates.p95) continue
          const one = groups.find((x) => x.test === g.test && x.n === g.n && x.count === 1)
          if (median(g.rows.map((r) => metric(r.b))) >= median(one.rows.map((r) => metric(r.b))))
            continue
        }
        eligible.push([host, g.test, g.n, g.count].join('/'))
      }
    }
    return eligible
  })
  assert.equal(passes.length, 2)
  const stable = passes[0].filter((key) => passes[1].includes(key))
  assert.deepEqual(stable, policy.candidates)
  assert.deepEqual(stable, ['web/E5/32/4', 'web/E6/64/2'])
  const hits = policy.measure.prepare.sizes.map((n) => stable.includes('web/E6/' + n + '/2'))
  assert.equal(
    hits.some((hit, i) => hit && hits[i + 1]),
    false,
  )
})

function ledger(width) {
  const slots = Array(width).fill(null)
  let sequence = 0
  return {
    claim(size) {
      assert.ok(Number.isInteger(size) && size > 0 && size <= width)
      const free = slots.flatMap((owner, i) => (owner === null ? [i] : [])).slice(0, size)
      if (free.length !== size) return null
      const id = ++sequence
      for (const i of free) slots[i] = { id, state: 'held' }
      return { id, slots: free }
    },
    retire(lease) {
      for (const i of lease.slots) if (slots[i]?.id === lease.id) slots[i].state = 'retiring'
    },
    drained(lease, slot) {
      if (slots[slot]?.id === lease.id && slots[slot].state === 'retiring') slots[slot] = null
    },
    active(lease, i) {
      return slots[i]?.id === lease.id && slots[i].state === 'held'
    },
    used() {
      return slots.filter(Boolean).length
    },
  }
}

test('C1 · an old release must not free a new owner, even after partial retirement', () => {
  for (let width = 1; width <= policy.limits.maxWorkers; width++) {
    for (let count = 1; count <= width; count++) {
      const capacity = ledger(width)
      const a = capacity.claim(count)
      assert.equal(capacity.claim(width), null)
      assert.equal(capacity.used(), count)
      capacity.retire(a)
      assert.equal(capacity.active(a, 0), false)
      assert.equal(capacity.claim(width), null)
      capacity.drained(a, 0)
      const b = capacity.claim(1)
      assert.deepEqual(b.slots, [0])
      capacity.retire(a)
      for (const i of a.slots) capacity.drained(a, i)
      assert.equal(capacity.used(), 1)
      assert.ok(capacity.active(b, 0))
      assert.equal(capacity.claim(width), null)
      capacity.retire(b)
      capacity.drained(b, 0)
      assert.equal(capacity.used(), 0)
    }
  }
})

test('C2 · a whole-pool lease, two explicit slices and no partial grant', () => {
  const capacity = ledger(4)
  const a = capacity.claim(4)
  assert.equal(capacity.claim(2), null)
  capacity.retire(a)
  for (const slot of a.slots) capacity.drained(a, slot)
  const w = capacity.claim(2)
  assert.equal(capacity.claim(4), null)
  const x = capacity.claim(2)
  assert.deepEqual(
    [w.slots, x.slots],
    [
      [0, 1],
      [2, 3],
    ],
  )
  assert.equal(capacity.used(), 4)
  capacity.retire(w)
  for (const slot of w.slots) capacity.drained(w, slot)
  assert.ok(x.slots.every((i) => capacity.active(x, i)))
  assert.equal(capacity.claim(4), null)
})

const scope = { id: 'relief', generation: 1 }
const request = (seq) => ({
  scope,
  through: seq * 1_000_000,
  seq,
  clock: 'build',
  cuts: {},
  inputs: [],
  maxTurns: 1,
})
function value(result) {
  assert.ok(result.ok, result.error?.code)
  return result.value
}
function error(result, code) {
  assert.equal(result.ok, false)
  assert.equal(result.error.code, code)
}
const ready = (ticket) => ({
  status: 'ready',
  outputs: [
    {
      scope: ticket.scope,
      at: ticket.at,
      clock: ticket.clock,
      revision: ticket.run,
      source: [...ticket.path, 'value'],
    },
  ],
})
function fixture({ dependent = false, fail = false } = {}) {
  const registry = { work: {}, contracts: { height: 'value' } }
  const children = ['a', 'b', 'c'].map((id) => {
    const deps = id === 'c' ? ['a', 'b'] : id === 'b' && dependent ? ['a'] : []
    registry.work[id] = {
      executor: 'cpu',
      inputs: Object.fromEntries(deps.map((name) => [name, 'height'])),
      outputs: id === 'c' ? {} : { value: 'height' },
      effects: id === 'c' ? ['publish'] : [],
      writes: [id],
    }
    return {
      kind: 'unit',
      id,
      clock: 'build',
      when: frequency(1),
      work: id,
      reads: Object.fromEntries(
        deps.map((child) => [child, { mode: 'same', from: { child, port: 'value' } }]),
      ),
    }
  })
  const root = { kind: 'group', id: 'build', pause: 'independent', children, inputs: {}, outputs: {} }
  const plan = value(compileExecution({ version: 1, sources: {}, maps: {}, root }, registry))
  const trace = [],
    published = [],
    discarded = []
  const bindings = {
    scope,
    initial: {},
    sources: {},
    authorize: (_, work) => ok({ [work.writes[0]]: work.writes[0] }),
    prepare(job) {
      trace.push(job)
      if (job.work === 'a' || (dependent && job.work === 'b')) return { status: 'pending' }
      if (fail && job.work === 'b' && job.ticket.attempt === 1)
        return { status: 'failed', error: issue('test.rock'), retry: true }
      return job.work === 'b' ? ready(job.ticket) : { status: 'ready', outputs: [] }
    },
    commit(turn) {
      published.push(turn.map((j) => j.work))
      return { status: 'committed', warnings: [] }
    },
    discard(turn) {
      discarded.push(turn.map((j) => j.work))
    },
  }
  return { plan, bindings, trace, published, discarded }
}
function ticket(report) {
  assert.equal(report.pending.length, 1)
  assert.equal(report.notices.length, 0)
  return report.pending[0]
}

test('X2 · authorize detects aliases that the work names alone cannot detect', () => {
  const { plan, bindings, trace } = fixture()
  error(
    plan.open({ ...bindings, authorize: (_, w) => ok({ [w.writes[0]]: 'same' }) }),
    'execution.writeConflict',
  )
  assert.deepEqual(trace, [])
})

test('X3 · a sibling cannot complete the first ticket, and a dependency consumes the new stamp', () => {
  for (const dependent of [false, true]) {
    const { plan, bindings, trace, published } = fixture({ dependent })
    const live = value(plan.open(bindings))
    try {
      const a = ticket(value(live.advance(request(1))))
      assert.deepEqual(
        trace.map((j) => j.work),
        ['a'],
      )
      error(
        live.complete({ ticket: { ...a, path: ['build', 'b'] }, result: ready(a) }),
        'execution.staleCompletion',
      )
      error(live.snapshot(), 'execution.pending')
      let r = value(live.complete({ ticket: a, result: ready(a) }))
      if (dependent) {
        const b = ticket(r)
        assert.deepEqual(trace[1].reads.a, ready(a).outputs[0])
        r = value(live.complete({ ticket: b, result: ready(b) }))
      }
      assert.equal(r.notices.length, 1)
      assert.deepEqual(published, [['a', 'b', 'c']])
      assert.deepEqual(trace[2].reads.a, ready(a).outputs[0])
      assert.equal(trace[2].reads.b.at, a.at)
    } finally {
      live.dispose()
    }
  }
})

test('X4 · retry pins the cut and the attempt; snapshots require a newer generation', () => {
  const { plan, bindings, published, discarded } = fixture({ fail: true })
  const live = value(plan.open(bindings))
  try {
    const a = ticket(value(live.advance(request(1))))
    const failure = value(live.complete({ ticket: a, result: ready(a) }))
    assert.equal(failure.notices[0].receipt.retry, true)
    assert.deepEqual(discarded, [['a', 'b']])
    assert.deepEqual(published, [])
    error(live.snapshot(), 'execution.pending')
    error(live.advance(request(2)), 'execution.pending')
    const retry = ticket(value(live.advance(request(1))))
    assert.deepEqual(retry, { ...a, attempt: 2 })
    error(live.complete({ ticket: a, result: ready(a) }), 'execution.staleCompletion')
    value(live.complete({ ticket: retry, result: ready(retry) }))
    assert.deepEqual(published, [['a', 'b', 'c']])
    const saved = value(live.snapshot())
    error(plan.open(bindings, saved), 'execution.generation')
    const resumed = value(plan.open({ ...bindings, scope: { ...scope, generation: 2 } }, saved))
    try {
      const next = ticket(value(resumed.advance({ ...request(2), scope: { ...scope, generation: 2 } })))
      assert.equal(next.run, 2)
      assert.equal(next.attempt, 1)
      error(resumed.complete({ ticket: retry, result: ready(retry) }), 'execution.staleCompletion')
    } finally {
      resumed.dispose()
    }
  } finally {
    live.dispose()
  }
})

test('X5 · stop publishes a prefix; disposal discards the pending turn once', () => {
  for (const stop of [true, false]) {
    const { plan, bindings, published, discarded, trace } = fixture()
    const live = value(plan.open(bindings))
    try {
      const a = ticket(value(live.advance(request(1))))
      if (stop) {
        const report = value(live.complete({ ticket: a, result: { ...ready(a), stop: true } }))
        assert.equal(report.stopped, true)
        assert.deepEqual(published, [['a']])
      } else {
        live.dispose()
        live.dispose()
        error(live.complete({ ticket: a, result: ready(a) }), 'execution.closed')
        assert.deepEqual(discarded, [['a']])
        assert.deepEqual(published, [])
      }
      assert.deepEqual(
        trace.map((j) => j.work),
        ['a'],
      )
    } finally {
      live.dispose()
    }
  }
})
