import assert from 'node:assert/strict'
import test from 'node:test'
import * as cpu from './model.mjs'

const project = (policy, used = 0) => ({ name: 'project', policy, used })
const plan = (policy) => ({ name: 'plan', policy })
const unit = (policy) => ({ name: 'execution', policy })
const host = { logical: 10, groups: 8 }
const width = (ctx) => cpu.decide(ctx).width

test('CPU hints bound capacity, including a zero-worker host', () => {
  const hints = [undefined, NaN, -1, 0, 1, 2, 4, 8, 10, 16, 32]
  const contexts = hints.map((logical) => cpu.resolve({ logical, groups: 100 }))
  assert.deepEqual(
    contexts.map((x) => x.maximum),
    [0, 0, 0, 0, 0, 1, 3, 7, 9, 15, 16],
  )
  assert.deepEqual(contexts.map(width), [0, 0, 0, 0, 0, 0, 3, 7, 9, 15, 16])
  assert.equal(width(cpu.resolve({ ...host, slots: 0 })), 0)
  assert.equal(width(cpu.resolve({ ...host, groups: 1 })), 0)
})

test('a child replaces a strategy and keeps every ancestor budget', () => {
  const policy = cpu.compose(
    cpu.reserve(2),
    cpu.compose(cpu.scale(0.75), cpu.limit(8)),
    cpu.lowLatency(),
  )
  const scopes = [
    project(policy),
    plan(cpu.compose(cpu.available(), cpu.roundRobin())),
    unit(cpu.serial()),
  ]
  const ctx = cpu.resolve(host, scopes)
  assert.equal(ctx.maximum, 6)
  assert.deepEqual(ctx.origin, { width: 'execution', placement: 'plan', goal: 'project' })
  assert.equal(width(ctx), 0)
  assert.equal(width(cpu.resolve(host, scopes.slice(0, 2))), 6)
  assert.deepEqual(cpu.resolve(host, JSON.parse(JSON.stringify(scopes))), ctx)
  assert.equal(width(cpu.resolve(host, [project(cpu.limit(0)), unit(cpu.available())])), 0)
  assert.equal(width(cpu.resolve(host, [project(cpu.compose(cpu.limit(6), cpu.scale(0.5)))])), 3)
  assert.equal(width(cpu.resolve(host, [project(cpu.compose(cpu.scale(0.5), cpu.limit(6)))])), 4)
})

test('an existing lease counts once per scope, including retirement and byte constraints', () => {
  const busy = { ...host, used: 3, retiring: 1 }
  const ctx = cpu.resolve(busy, [project(cpu.limit(6), 2)])
  assert.equal(ctx.maximum, 6)
  assert.equal(ctx.available, 4)
  assert.deepEqual(cpu.decide(ctx), { width: 4, reason: 'contended' })
  assert.equal(width(cpu.resolve({ ...busy, fit: 4, freeFit: 2 })), 2)
  assert.equal(width(cpu.resolve({ ...busy, freeFit: 1 })), 0)
  assert.equal(width(cpu.resolve({ ...host, slots: 4, used: 2, retiring: 1 })), 0)
})

test('one worker is different from local serial execution, strict requests can fail', () => {
  const one = { ...host, groups: 1 }
  assert.equal(width(cpu.resolve(one, [unit(cpu.fixed(1))])), 1)
  assert.equal(width(cpu.resolve(one, [unit(cpu.serial())])), 0)
  assert.throws(() => width(cpu.resolve(one, [unit(cpu.parallel())])), /infeasible/)
  assert.throws(
    () => width(cpu.resolve(host, [project(cpu.limit(2)), unit(cpu.fixed(3))])),
    /infeasible/,
  )
  assert.throws(() => cpu.resolve(host, [plan(cpu.compose(cpu.serial(), cpu.adaptive()))]), /conflict/)
  assert.throws(() => cpu.resolve(host, [plan(cpu.scale(1.1))]), /scale/)
  assert.throws(() => cpu.resolve(host, [plan(cpu.fixed(0))]), /integer/)
  assert.throws(() => cpu.resolve(host, [plan({ op: 'foreign' })]), /unknown/)
})

test('a new versioned allocator consumes data, never a pool or a callback in the plan', () => {
  const ref = cpu.algorithm('studio.workload', 1, { grain: 1024 })
  const context = cpu.resolve({ ...host, units: 2500 }, [plan(JSON.parse(JSON.stringify(ref)))])
  const registry = new Map()
  assert.throws(() => cpu.decide(context, {}, registry), /unregistered/)
  registry.set('studio.workload@1', ({ available, units }, { grain }) =>
    Math.min(available, Math.ceil(units / grain)),
  )
  assert.equal(cpu.decide(context, {}, registry).width, 3)
  const limited = cpu.resolve({ ...host, units: 2500, freeFit: 2 }, [plan(ref)])
  assert.equal(cpu.decide(limited, {}, registry).width, 2)
  const revised = cpu.resolve({ ...host, units: 2500 }, [plan(cpu.algorithm(ref.id, 2, ref.params))])
  assert.throws(() => cpu.decide(revised, {}, registry), /unregistered/)
  registry.set('studio.workload@2', ({ available, units }, { grain }) =>
    Math.min(available, Math.floor(units / grain)),
  )
  assert.equal(cpu.decide(revised, {}, registry).width, 2)
  assert.equal(cpu.decide(context, {}, registry).width, 3)
  for (const value of [-1, 1.5, NaN, 9, Promise.resolve(2)]) {
    registry.set('studio.workload@1', () => value)
    assert.throws(() => cpu.decide(context, {}, registry), /integer/)
  }
})

test('the documented project, plan and execution scopes intersect without adding their usage', () => {
  const scopes = [
    { ...project(cpu.reserve(2), 3), retiring: 1 },
    { ...plan(cpu.scale(0.75)), used: 2 },
  ]
  const busy = { ...host, used: 3, retiring: 1 }
  const context = cpu.resolve(busy, scopes)
  assert.equal(context.maximum, 6)
  assert.equal(context.available, 4)
  assert.deepEqual(cpu.decide(context), { width: 4, reason: 'contended' })
  assert.throws(() => width(cpu.resolve(busy, [...scopes, unit(cpu.fixed(5))])), /infeasible/)
  assert.equal(width(cpu.resolve(busy, [...scopes, unit(cpu.serial())])), 0)
})

test('the same two traces can favour workers for throughput and local execution for p95', () => {
  const variable = { open: 40, rounds: [...Array(18).fill(10), 70, 50], save: 10, close: 10 }
  const steady = { open: 0, rounds: Array(20).fill(20), close: 0 }
  const choose = (goal) => {
    const ctx = cpu.resolve({ ...host, groups: 2 }, [project(goal)])
    let history = {}
    for (const trace of [variable, steady]) {
      history = cpu.observe(history, cpu.decide(ctx, history), cpu.cost(ctx.goal, trace))
    }
    return cpu.decide(ctx, history).width
  }
  assert.equal(cpu.cost(cpu.throughput(), variable), 18)
  assert.equal(cpu.cost(cpu.lowLatency(), variable), 50)
  assert.equal(choose(cpu.throughput()), 2)
  assert.equal(choose(cpu.lowLatency()), 0)
  for (const rounds of [[], [0], [0.2]]) {
    assert.equal(cpu.cost(cpu.throughput(), { ...steady, rounds }), null)
  }
  assert.throws(() => cpu.cost(cpu.lowLatency(), { ...steady, rounds: [NaN] }), /duration/)
})

test('adaptive selection samples naturally, smooths cost and waits for two wins', () => {
  const context = cpu.resolve({ ...host, groups: 4 })
  let history = {}
  const path = []
  for (const cost of [100, 200, 130, 260, 260]) {
    const decision = cpu.decide(context, history)
    path.push(decision.width)
    history = cpu.observe(history, decision, cost)
    if (path.length === 4) {
      assert.equal(history.scores[4], 140)
      assert.equal(history.winner, 4)
      assert.equal(history.challenger, 2)
    }
  }
  assert.deepEqual(path, [4, 0, 2, 4, 4])
  assert.equal(history.scores[4], 170)
  assert.deepEqual(cpu.decide(context, history), { width: 2, reason: 'hold' })
  assert.equal(cpu.decide(context).width, 4)
})

test('serial can win, a probe follows eight stable choices, failures do not teach', () => {
  const context = cpu.resolve({ ...host, groups: 4 })
  let history = {}
  for (const cost of [200, 100, 100]) history = cpu.observe(history, cpu.decide(context, history), cost)
  for (let i = 0; i < 8; i++) {
    const decision = cpu.decide(context, history)
    assert.deepEqual(decision, { width: 0, reason: 'hold' })
    history = cpu.observe(history, decision, 100)
  }
  const probe = cpu.decide(context, history)
  assert.deepEqual(probe, { width: 4, reason: 'probe' })
  assert.equal(cpu.observe(history, probe, null), history)
  const pressured = cpu.decide(cpu.resolve({ ...host, groups: 4, freeFit: 2 }), history)
  assert.equal(cpu.observe(history, pressured, 1), history)
  assert.equal(cpu.decide(context, cpu.observe(history, probe, 200)).reason, 'hold')
})

test('all legal CPU widths terminate exploration and never exceed their envelope', () => {
  for (let maximum = 2; maximum <= 16; maximum++) {
    const context = cpu.resolve({ logical: 32, groups: maximum })
    let history = {}
    for (let i = 0; i < 50; i++) {
      const next = cpu.decide(context, history)
      assert(next.width === 0 || (next.width >= 2 && next.width <= maximum))
      if (i >= 5) assert.notEqual(next.reason, 'sample')
      history = cpu.observe(history, next, 100 - next.width)
    }
    assert.equal(history.winner, maximum)
  }
})

test('weighted placement keeps groups intact and returns the map in input order', () => {
  const weights = [9, 1, 7, 1, 5, 1]
  const rr = cpu.assign(weights, 2, cpu.roundRobin())
  const balanced = cpu.assign(weights, 2, cpu.balance())
  assert.deepEqual(rr, [0, 1, 0, 1, 0, 1])
  assert.deepEqual(balanced, [0, 0, 1, 0, 1, 0])
  const loads = (slots) =>
    slots.reduce(
      (out, slot, i) => {
        out[slot] += weights[i]
        return out
      },
      [0, 0],
    )
  assert.deepEqual(loads(rr), [21, 3])
  assert.deepEqual(loads(balanced), [12, 12])
  assert.deepEqual(cpu.assign([1, 1, 1, 1], 2, cpu.balance()), [0, 1, 0, 1])
})
