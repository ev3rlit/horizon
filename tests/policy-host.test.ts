import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import * as cpu from 'everlight-engine/cpu'
import * as node from 'everlight-engine/cpu/node'
import * as e from 'everlight-engine/execution'
import { runtime, world, clock, entity, component } from 'everlight-engine'
import type { Result } from 'everlight-engine/result'
import { platformBindings } from '../packages/engine/src/cpu/platform.js'
import { rootOf } from '../packages/engine/src/cpu/internal.js'
import { seriesAdapter, seriesSource } from './fixtures/execution/series.js'

const entry = new URL('./policy-world-worker.ts', import.meta.url)
const adapters = e.adapters(seriesAdapter())
const fixed = e.policy(cpu.fixed(2))
const input = (prefix: string) =>
  ['A', 'B', 'C', 'D'].map((id) => ({ scope: { id: prefix + id, generation: 1 }, config: 2 }))
const source = seriesSource(input(''))
function take<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const compile = (p?: cpu.Policy) => take(e.compileExecution(source.document, source.registry, p))
const job = (plan: e.ExecutionPlan, prefix = '') => e.batch(plan, source.adapter, input(prefix))
const batch = job(compile())
const platform = (logical: number, capacity = 256 * 1024 ** 2) =>
  platformBindings(
    'node',
    () => logical,
    capacity,
    (url) => url,
    node.nodeCpuPool,
  )
function refused(r: Result<unknown>, code: string) {
  assert(!r.ok)
  assert.equal(r.error.code, code, JSON.stringify(r.error))
  return r.error
}
test('a policy job owns immutable data but obtains fresh admission on every open', async () => {
  const original = seriesAdapter()
  const values: e.ExecutionData[] = []
  const adapter: e.ExecutionAdapter = {
    ...original,
    validate(config) {
      values.push(config)
      return original.validate(values.length === 1 ? 1 : null)
    },
  }
  const owner = { scope: { id: 'North', generation: 1 }, config: { samples: [1, -0] } }
  const declaration = e.batch(compile(), source.adapter, [owner])
  owner.config.samples[0] = 100
  const host = e.host(undefined, e.adapters(adapter))
  try {
    const session = take(await host.open(declaration))
    await session.close()
    refused(await host.open(declaration), 'series.shape')
    assert.equal(values.length, 2)
    assert.deepEqual(values[0], { samples: [1, -0] })
    assert.equal(values[0], values[1])
    assert.ok(Object.isFrozen(values[0]))
    assert.ok(Object.isFrozen((values[0] as typeof owner.config).samples))
    assert.equal(host.inspect().used, 0)
  } finally {
    await host.close()
  }
})
test('P2.1 CPU hints, absent entries and hard requirements', async () => {
  for (const [i, n] of [NaN, 1, 2, 4, 8, 10, 16, 32].entries()) {
    const h = e.host(undefined, platform(n).workers(entry), adapters)
    assert.equal(h.inspect().limit, [0, 0, 1, 3, 7, 9, 15, 16][i])
    if (i < 3) {
      const local = take(await h.open(batch))
      assert.equal(local.decision().actual, 0)
      const denied = refused(await h.open(batch, fixed), 'policy.capacity')
      assert.equal(denied.context.reason, 'slots')
      assert.equal(denied.context.available, h.inspect().limit)
      assert.deepEqual(denied.context.sourcePath, ['root', 'slots'])
    }
    await h.close()
  }
  const host = e.host(undefined, adapters)
  const local = take(await host.open(batch))
  assert.equal(local.decision().reason, 'no-entry')
  refused(await host.open(batch, fixed), 'policy.unsupported')
  await host.close()
})
test('P2.2 capacity distinguishes owner count from remaining installation bytes', async () => {
  for (const [bytes, reason, path, available] of [
    [1, 'bytes', ['root', 'bytes'], 0],
    [256 * 1024 ** 2, 'groups', ['sessions'], 4],
  ] as const) {
    const host = e.host(undefined, platform(8, bytes).workers(entry), adapters)
    try {
      const denied = refused(await host.open(batch, e.policy(cpu.fixed(5))), 'policy.capacity')
      assert.equal(denied.context.available, available)
      assert.equal(denied.context.reason, reason)
      assert.deepEqual(denied.context.sourcePath, path)
      assert.equal(host.inspect().used, 0)
      assert.equal(host.inspect().bytes, 0)
    } finally {
      await host.close()
    }
  }
})
test('two derived plans share their parent cap and inherited limits cannot be raised', async () => {
  const parent = compile(e.policy(cpu.limit(2)))
  const a = job(e.withPolicy(parent, fixed))
  const b = job(e.withPolicy(parent, e.policy(cpu.limit(6))), 'second')
  const host = e.host(e.policy(cpu.limit(4)), platform(8).workers(entry, cpu.reuse()), adapters)
  try {
    const first = take(await host.open(a))
    const denied = refused(await host.open(b, fixed), 'policy.capacity')
    assert.equal(denied.kind, 'rejection')
    assert.deepEqual(denied.path, ['requests', 0])
    assert.deepEqual(JSON.parse(JSON.stringify(denied)), denied)
    assert.equal(denied.context.required, 2)
    assert.equal(denied.context.limit, 2)
    assert.equal(denied.context.slots, 5)
    assert.equal(denied.context.available, 0)
    assert.equal(denied.context.reason, 'scope')
    assert.deepEqual(denied.context.sourcePath, ['plans', 0, 'policy', 'rules', 0])
    assert.equal(host.inspect().used, 2)
    const local = take(await host.open(b))
    assert.equal(local.decision().actual, 0)
    assert.equal(local.decision().maximum, 2)
    assert.equal(local.decision().available, 0)
    await first.close()
    const next = take(await host.open(b))
    assert.equal(next.decision().actual, 2)
    assert.equal(next.decision().reused, 2)
    assert.equal(host.inspect().used, 2)
    assert.equal(next.close(), next.close())
    await next.close()
    refused(await host.openTogether([e.request(b), e.request(b)]), 'policy.conflict')
    assert.equal(host.inspect().used, 0)
  } finally {
    await host.close()
  }
})
test('P2.2 a strict group reports the binding policy and available width before installation', async () => {
  const host = e.host(e.policy(cpu.limit(4)), platform(8).workers(entry), adapters)
  try {
    const first = e.request(batch, { policy: fixed })
    const second = job(compile(), 'second')
    const blocked = e.request(second, {
      policy: e.policy(cpu.scale(0.25), cpu.limit(3), cpu.fixed(2)),
    })
    const denied = refused(await host.openTogether([first, blocked]), 'policy.capacity')
    assert.deepEqual(denied.path, ['requests', 1])
    assert.equal(denied.context.available, 1)
    assert.equal(denied.context.reason, 'limit')
    assert.deepEqual(denied.context.sourcePath, ['request', 'policy', 'rules', 0])
    const shared = e.request(second, { policy: e.policy(cpu.fixed(3)) })
    const exhausted = refused(await host.openTogether([first, shared]), 'policy.capacity')
    assert.deepEqual(exhausted.path, ['requests', 1])
    assert.equal(exhausted.context.available, 2)
    assert.equal(exhausted.context.reason, 'scope')
    assert.deepEqual(exhausted.context.sourcePath, ['project', 'executionPolicy', 'rules', 0])
    assert.deepEqual(host.inspect(), { used: 0, pending: 0, retiring: 0, idle: 0, bytes: 0, limit: 7 })
  } finally {
    await host.close()
  }
})
test('P2.2 a shared project restriction keeps its origin across a world and a batch', async () => {
  const worldPlan = runtime.compile(
    runtime.define(
      world.define('Meter', clock.manual(1), entity.define('Gauge', component('n', 0))),
      ['A', 'B'].map((id) => world.instance(id, 'Meter')),
      e.policy(cpu.limit(2)),
    ),
  )
  const host = e.host(undefined, platform(8).workers(entry), adapters)
  try {
    const denied = refused(
      await host.openTogether([
        e.request(worldPlan, { policy: fixed }),
        e.request(batch, { policy: fixed }),
      ]),
      'policy.capacity',
    )
    assert.deepEqual(denied.path, ['requests', 1])
    assert.equal(denied.context.available, 0)
    assert.equal(denied.context.reason, 'scope')
    assert.deepEqual(denied.context.sourcePath, ['project', 'executionPolicy', 'rules', 0])
    assert.equal(host.inspect().used, 0)
  } finally {
    await host.close()
  }
})
test('host rejects mismatching project and reentrant algorithm without opening ports', async () => {
  const project = runtime.define(
    world.define('Meter', clock.manual(1), entity.define('Gauge', component('n', 0))),
    world.instance('A', 'Meter'),
    e.policy(cpu.serial()),
  )
  let count = 0
  let nested: Promise<Result<unknown>> | undefined
  const fn = cpu.register('test.try', 1, z.strictObject({}), (): number => {
    count++
    nested = h.open(batch)
    return 0
  })
  const h = e.host(e.policy(cpu.adaptive()), fn, adapters)
  refused(await h.open(runtime.compile(project)), 'policy.projectMismatch')
  refused(await h.open(batch, e.policy(cpu.algorithm('test.try', 1, {}))), 'policy.reentrant')
  assert(nested)
  refused(await nested, 'policy.reentrant')
  assert.equal(count, 1)
  await h.close()
})
test('borrowing shares real root usage, rechecks strategy races and never closes the lender', async () => {
  const pool = node.nodeCpuPool(2, entry)
  const root = rootOf(pool)
  let calls = 0
  let release: (() => Promise<void>) | undefined
  const fn = cpu.register('test.race', 1, z.strictObject({}), ({ available }) => {
    calls++
    assert.equal(available, 2)
    const lease = root.claim(1, 8, 'execution')
    release = () => lease.release()
    return 2
  })
  const h = e.host(undefined, platform(8).borrow(pool), adapters, fn)
  try {
    refused(await h.open(batch, e.policy(cpu.algorithm('test.race', 1, {}))), 'policy.changed')
    assert.equal(calls, 1)
    assert.equal(pool.inspect().used, 1)
    await release?.()
    const forced = take(await h.open(batch, e.policy(cpu.fixed(1))))
    assert.equal(forced.decision().actual, 1)
    await h.close()
    assert.equal(h.inspect().idle, 0)
    await root.claim(2, 0, 'execution').release()
  } finally {
    await h.close()
    await pool.close()
  }
})
test('host closure during initial installation never returns a partial session', async () => {
  const h = e.host(undefined, platform(8).workers(entry), adapters)
  const pending = h.open(batch, fixed)
  const closing = h.close()
  assert.equal(closing, h.close())
  refused(await pending, 'policy.closed')
  await closing
  refused(await h.open(batch), 'policy.closed')
  const { used, pending: n, bytes, retiring, idle } = h.inspect()
  assert.deepEqual([used, n, bytes, retiring, idle], [0, 0, 0, 0, 0])
})
test('automatic retry refuses changed authority on fallback to local owners', async () => {
  const original = seriesAdapter(true)
  const seen = new Set<string>()
  const adapter: e.ExecutionAdapter = {
    ...original,
    authorize(scope, path, work) {
      const result = original.authorize(scope, path, work)
      if (!result.ok) return result
      const key = scope.id + JSON.stringify(path)
      if (seen.has(key))
        return {
          ...result,
          value: Object.fromEntries(work.writes.map((w) => [w, 'changed.' + scope.id + '.' + w])),
        }
      seen.add(key)
      return result
    },
  }
  const s = seriesSource(input(''), adapter)
  const b = e.batch(take(e.compileExecution(s.document, s.registry)), adapter.registration, s.sessions)
  const h = e.host(fixed, platform(8).workers(entry), e.adapters(adapter))
  try {
    refused(await h.open(b, e.policy(cpu.adaptive())), 'execution.writeConflict')
    assert.equal(h.inspect().used, 0)
  } finally {
    await h.close()
  }
})
test('a lender revoking a live world does not publish an adaptive score', async () => {
  const pool = node.nodeCpuPool(2, entry)
  const project = runtime.define(
    world.define('Meter', clock.manual(1), entity.define('Gauge', component('n', 0))),
    world.instance('A', 'Meter'),
    world.instance('B', 'Meter'),
  )
  const h = e.host(project, platform(8).borrow(pool))
  try {
    const w = take(await h.open(runtime.compile(project)))
    take(await w.dispatch({ verb: 'execute', operation: world.step(world.ref('A')) }))
    await pool.close()
    await w.close()
    assert.equal(w.decision().learning, 'failure')
    assert.deepEqual(w.decision().scores, {})
  } finally {
    await h.close()
    await pool.close()
  }
})
