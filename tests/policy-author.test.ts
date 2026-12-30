import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { parse, stringify } from 'yaml'
import { runtime, world, clock } from '../packages/engine/src/public.js'
import * as cpu from '../packages/engine/src/cpu/index.js'
import { makeRegistry, normalizePolicy, resolvePolicy } from '../packages/engine/src/cpu/policy.js'
import {
  batch,
  adapters,
  adapterList,
  describeTarget,
  withPolicy,
  policy,
} from '../packages/engine/src/execution/policy-plan.js'
import { compileExecution } from '../packages/engine/src/execution/plan.js'
import { EngineFault } from '../packages/engine/src/result.js'
import { seriesAdapter, seriesSource } from './fixtures/execution/series.js'

const fail = (code: string) => (e: unknown) =>
  e instanceof EngineFault && e.data.kind === 'rejection' && e.data.code === 'policy.' + code
const village = runtime.define(
  world.define('Village', clock.manual(1)),
  world.instance('North', 'Village'),
)
const byWork = cpu.algorithm('studio.workload', 1, { grain: 1024 })
const base = cpu.compose(cpu.reserve(2), byWork)

test('P1.1 CPU fragments close over ordered composition and normalize policy numbers only', () => {
  assert.deepEqual(cpu.compose(), [])
  const nested = cpu.compose(base, cpu.balance())
  assert.deepEqual(policy(nested), policy(cpu.reserve(2), byWork, cpu.balance()))
  assert.deepEqual(
    policy(nested),
    JSON.parse(
      readFileSync('docs/features/execution-policy/contract.ko.md', 'utf8').match(
        /```json\n([\s\S]*?)\n```/,
      )![1],
    ),
  )
  const params = { a: [-0, 1] }
  const rule = cpu.algorithm('studio.workload', 1, params)
  params.a[1] = 2
  assert.deepEqual(rule.params, { a: [0, 1] })
  assert(Object.isFrozen(rule.params.a))
  assert.equal(Object.is(cpu.scale(-0).factor, 0), true)
  assert.equal(Object.is(params.a[0], -0), true)
  assert(Object.isFrozen(nested))
})

test('P1.1 YAML, runtime and compiled game identity survive nested policies', () => {
  const plain = runtime.compile(village)
  const declaration = runtime.define(runtime.define(village, policy(base)), policy(cpu.balance()))
  const encoded = runtime.serialize(declaration)
  const parsed = runtime.parse(encoded)
  assert.deepEqual(parsed.executionPolicy, policy(base, cpu.balance()))
  assert.equal(runtime.serialize(parse(stringify(parsed))), encoded)
  assert.equal(runtime.hash(declaration), plain.hash)
  const compiled = runtime.compile(declaration, {}, policy(cpu.scale(0.75)))
  assert.deepEqual(compiled, plain)
  assert.equal(runtime.serialize(compiled.ir), runtime.serialize(village))
  assert.equal('executionPolicy' in compiled.ir, false)
  assert.equal('executionPolicy' in runtime.core(compiled), false)
  const replay = withPolicy(compiled, policy(cpu.serial()))
  assert.notEqual(compiled, replay)
  assert.equal(runtime.core(compiled), runtime.core(replay))
  const a = runtime.run(compiled),
    b = runtime.run(replay)
  try {
    assert.notEqual(runtime.host(a), runtime.host(b))
  } finally {
    runtime.close(a)
    runtime.close(b)
  }
})

test('P1.2 policy errors include conflicting paths and reject hidden or executable data without reading accessors', () => {
  assert.throws(
    () => runtime.define(village, policy(cpu.balance()), policy(cpu.roundRobin())),
    (e: unknown) => {
      if (!(e instanceof EngineFault)) return false
      assert.equal(e.data.code, 'policy.conflict')
      assert.deepEqual(e.data.context.first, ['policy', 'rules', 0])
      assert.deepEqual(e.data.context.second, ['policy', 'rules', 1])
      return true
    },
  )
  for (const values of [
    [cpu.fixed(1), cpu.serial()],
    [cpu.lowLatency(), cpu.throughput()],
    [cpu.balance(), cpu.balance()],
  ])
    assert.throws(() => policy(...values), fail('conflict'))
  for (const x of [-1, 1.5, Infinity, NaN, 2 ** 53]) assert.throws(() => cpu.reserve(x), fail('invalid'))
  for (const x of [0, 17]) assert.throws(() => cpu.fixed(x), fail('invalid'))
  assert.throws(() => runtime.compile(village, { maxWorkers: 4 } as never), fail('invalid'))
  let reads = 0
  const bad = {
    get op() {
      reads++
      return 'available'
    },
  }
  const cycle: unknown[] = []
  cycle.push(cycle)
  for (const rule of [
    bad,
    cycle,
    { op: 'serial', callback: () => 1 },
    { op: 'fixed', count: 1, pool: {} },
    { op: 'limit', count: 1, other: 0 },
    cpu.fresh(),
  ]) {
    assert.throws(
      () => normalizePolicy({ kind: 'execution.policy', version: 1, rules: [rule] }),
      fail('invalid'),
    )
  }
  assert.equal(reads, 0)
  assert.throws(() => normalizePolicy({ ...policy(), version: 2 }), fail('invalid'))
  assert.throws(() => cpu.algorithm('bad id', 1, {}), fail('invalid'))
})

test('P1.2 registrations are local, synchronous and preserve exact parameters', () => {
  let calls = 0
  const schema = z.strictObject({ grain: z.int().positive() })
  const binding = cpu.register('studio.workload', 1, schema, (facts, params) => {
    calls++
    assert(Object.isFrozen(facts))
    assert(Object.isFrozen(params))
    return Math.min(facts.available, Math.ceil(facts.units / params.grain))
  })
  const registry = makeRegistry([binding])
  assert.throws(() => cpu.algorithm('studio.workload', 1, { binding }), fail('invalid'))
  assert.throws(
    () => normalizePolicy({ ...policy(), maxWorkers: 2 }),
    (error: unknown) => {
      if (!(error instanceof EngineFault)) return false
      assert.deepEqual(error.path, ['policy', 'maxWorkers'])
      return true
    },
  )
  assert.throws(() => makeRegistry([binding, binding]), fail('registration'))
  assert.throws(() => makeRegistry([]).validate(byWork), fail('registration'))
  assert.throws(() => registry.validate({ ...byWork, version: 2 }), fail('registration'))
  assert.throws(() => registry.validate({ ...byWork, params: { grain: 1, key: 2 } }), fail('parameters'))
  assert.throws(() => cpu.register('bad', 1, z.object({}), () => 1), fail('registration'))
  for (const [invalid, params] of [
    [z.strictObject({ grain: z.number().default(1) }), {}],
    [z.strictObject({ grain: z.number().transform((v) => v + 1) }), { grain: 1 }],
    [z.strictObject({ grain: z.number().refine(async () => true) }), { grain: 1 }],
  ] as const) {
    const instance = makeRegistry([cpu.register('studio.workload', 1, invalid, () => 1)])
    assert.throws(() => instance.validate({ ...byWork, params }), fail('parameters'))
  }
  const plan = runtime.compile(village, policy(byWork))
  const info = describeTarget(plan)
  assert.equal(info.plans.length, 1)
  registry.validate(byWork)
  assert.equal(calls, 0)
  for (const n of [4, 2]) {
    assert.equal(registry.choose(byWork, { available: n, groups: 5, units: 2500 }), Math.min(3, n))
  }
  assert.equal(calls, 2)
  for (const result of [-1, 2.5, 5, NaN, Infinity, Promise.resolve(1), 'throw']) {
    const entry = cpu.register('studio.workload', 1, schema, () => {
      if (result === 'throw') throw Error('ignored')
      return result as number
    })
    assert.throws(
      () => makeRegistry([entry]).choose(byWork, { available: 4, groups: 4, units: 4 }),
      fail('decision'),
    )
  }
})

test('P1.3 plan links preserve the identity of shared ancestors, not the hash of a game', () => {
  const project = runtime.define(village, policy(cpu.serial(), cpu.limit(0), cpu.lowLatency()))
  const plan = runtime.compile(project, policy(cpu.scale(0.5), cpu.roundRobin()))
  const replay = withPolicy(plan, policy(cpu.limit(6), cpu.available()))
  const sibling = withPolicy(plan, policy(cpu.adaptive()))
  const item = describeTarget(replay)
  const result = resolvePolicy(item.project, item.plans, policy(cpu.parallel()))
  assert.deepEqual(
    result.constraints.map(({ rule }) => rule),
    [cpu.reserve(1), cpu.limit(0), cpu.scale(0.5), cpu.limit(6)],
  )
  assert.deepEqual(
    result.constraints.map(({ level }) => level),
    [0, 1, 2, 3],
  )
  assert.deepEqual(result.width, cpu.parallel())
  assert.deepEqual(result.placement, cpu.roundRobin())
  assert.deepEqual(result.goal, cpu.lowLatency())
  assert.deepEqual(result.origin, {
    width: ['request', 'policy', 'rules', 0],
    goal: ['project', 'executionPolicy', 'rules', 2],
    placement: ['plans', 0, 'policy', 'rules', 1],
  })
  assert.equal(describeTarget(sibling).plans[0].key, item.plans[0].key)
  assert.notEqual(describeTarget(sibling).plans[1].key, item.plans[1].key)
  assert.notEqual(describeTarget(runtime.compile(project)).plans[0].key, item.plans[0].key)
  assert.throws(() => withPolicy({ ...plan }, policy()), fail('unlinked'))
})

test('P1.3 independently compiled clocks carry detached registration, inputs and private graph links', () => {
  const owners = [{ scope: { id: 'North', generation: 1 }, config: 1 }]
  const source = seriesSource(owners)
  const compiled = compileExecution(source.document, source.registry, policy(cpu.available()))
  assert(compiled.ok)
  const derived = withPolicy(compiled.value, policy(cpu.serial()))
  const reg = { ...source.adapter }
  const job = batch(derived, reg, owners)
  const baseJob = batch(compiled.value, reg, owners)
  const input = describeTarget(job)
  const adapter = seriesAdapter()
  const bindings = adapters(adapter)
  assert.throws(() => cpu.algorithm('studio.workload', 1, { bindings }), fail('invalid'))
  assert.throws(() => cpu.algorithm('studio.workload', 1, { job }), fail('invalid'))
  assert.deepEqual(adapterList(bindings)?.[0].registration, reg)
  assert.equal(adapterList({ ...bindings }), undefined)
  assert.equal(input.plans[0].key, describeTarget(baseJob).plans[0].key)
  assert.equal(input.plans.length, 2)
  reg.version = 200
  owners[0].config = 23
  assert.equal(input.source?.sessions[0].config, 1)
  assert.equal(input.source?.adapter.version, 1)
  assert.equal(derived.document, compiled.value.document)
  assert.equal('executionPolicy' in derived.document, false)
  assert.throws(() => batch({ ...derived }, reg, owners), fail('unlinked'))
  assert.throws(() => describeTarget({ ...job }), fail('unlinked'))
  assert.throws(() => describeTarget(derived as never), fail('unlinked'))
  const conflict = compileExecution(source.document, source.registry, {
    ...policy(),
    rules: [cpu.serial(), cpu.parallel()],
  })
  assert(!conflict.ok)
  assert.equal(conflict.error.code, 'policy.conflict')
})
