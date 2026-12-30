import assert from 'node:assert/strict'
import { availableParallelism } from 'node:os'
import test from 'node:test'
import {
  at,
  clock,
  component,
  emit,
  entity,
  increment,
  parallel,
  runtime,
  seconds,
  when,
  world,
} from 'everlight-engine'
import * as cpu from 'everlight-engine/cpu'
import * as node from 'everlight-engine/cpu/node'
import * as execution from 'everlight-engine/execution'
import { EngineFault, issue, type Result } from 'everlight-engine/result'
import { responder } from '../packages/engine/src/cpu/endpoint.js'
import { createCpuPool } from '../packages/engine/src/cpu/internal.js'
import { seriesAdapter, seriesSource } from './fixtures/execution/series.js'

// The same module accepts both protocols, but each thread still has exactly
// one domain and one lease. Both start and rollback exercise real Node ports.
const worker = new URL('./policy-world-worker.ts', import.meta.url)
const ids = ['A', 'B', 'C', 'D']
const project = runtime.define(
  world.define(
    'Clock',
    clock.manual(1),
    entity.define(
      'Gauge',
      component('total', 0),
      when(at(seconds(0)), emit('opened', 1)),
      when(at(seconds(1)), increment('total', 1)),
    ),
  ),
  ids.map((id) => world.instance(id, 'Clock')),
  execution.policy(cpu.limit(4)),
)
const plan = runtime.compile(project)
const step = {
  verb: 'execute',
  operation: parallel(...ids.map((name) => world.step(world.ref(name)))),
} as const
const input = ids.map((id, i) => ({ scope: { id, generation: 1 }, config: i + 1 }))
const rows = (seq: number) =>
  input.map(({ scope }) => ({
    scope,
    clock: 'sample',
    seq,
    through: seq * 1_000_000,
    inputs: [],
    cuts: {},
  }))
const fixed = execution.policy(cpu.fixed(2))
function take<T>(r: Result<T>) {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
function setup(dependent = false, platform = node.workers(worker, cpu.reuse())) {
  const adapter = seriesAdapter(dependent)
  const s = seriesSource(input, adapter)
  const job = execution.batch(
    take(execution.compileExecution(s.document, s.registry)),
    adapter.registration,
    input,
  )
  const host = execution.host(project, platform, execution.adapters(adapter))
  return { job, host }
}
const four = { skip: availableParallelism() < 5 && 'four allocatable worker slots required' }
function released(host: execution.PolicyHost) {
  const { used, retiring, pending, bytes } = host.inspect()
  assert.deepEqual([used, retiring, pending, bytes], [0, 0, 0, 0])
}

for (const order of ['world-first', 'batch-first'])
  test('policy host shares four slots in both orders: ' + order, four, async () => {
    const { host, job } = setup()
    const sync = runtime.run(plan)
    try {
      const worldFirst = order === 'world-first'
      const first = take(await host.open(worldFirst ? plan : job))
      const second = take(await host.open(worldFirst ? job : plan))
      assert.deepEqual([first.decision().actual, second.decision().actual], [4, 0])
      await Promise.all([first.close(), second.close()])
      released(host)
      const pending: string[] = []
      const w = execution.request(plan, {
        world: {
          onPublished({ outputs }) {
            pending.push(...outputs.map((o) => o.world.id))
            throw Error('observer exception')
          },
        },
      })
      const b = execution.request(job)
      const [worlds, batch] = worldFirst
        ? take(await host.openTogether([w, b]))
        : await (async () => {
            const [x, y] = take(await host.openTogether([b, w]))
            return [y, x] as const
          })()
      assert.deepEqual(pending, ids)
      assert.deepEqual([worlds.decision().actual, batch.decision().actual], [2, 2])
      assert.equal(new Set([...worlds.decision().slots, ...batch.decision().slots]).size, 4)
      assert.equal(host.inspect().used, 4)
      const pair = await Promise.all([worlds.dispatch(step), batch.advance(rows(1))])
      assert.deepEqual(pair[0], runtime.dispatch(sync, step))
      assert.deepEqual(
        take(pair[1]).rows.map((row) => row.scope.id),
        ids,
      )
      const state = take(await worlds.dispatch({ verb: 'observe' })) as {
        diagnostics: { code: string }[]
      }
      assert.equal(state.diagnostics.at(-1)?.code, 'world.observer')
      const saved = await worlds.checkpoint()
      const restore = execution.request(plan, { policy: fixed, world: { resume: saved } })
      saved.data.fill(0)
      const prior = batch.decision().slots
      await worlds.close()
      assert.equal(host.inspect().used, 2)
      const restored = take(await host.open(restore))
      assert.equal(restored.decision().reused, 2)
      assert.deepEqual(batch.decision().slots, prior)
      assert.deepEqual(await restored.dispatch(step), runtime.dispatch(sync, step))
      assert.equal(take(await batch.advance(rows(2))).publication, 2)
      await Promise.all([restored.close(), batch.close()])
      released(host)
    } finally {
      runtime.close(sync)
      await host.close()
      assert.equal(host.inspect().idle, 0)
      released(host)
    }
  })

test(
  'failed installation rolls a strict group back and automatic fallback publishes once',
  four,
  async () => {
    // This registration is valid on the host but intentionally absent from
    // the deployment, so the error occurs *after* admission.
    const { host, job } = setup(true)
    const published: string[] = []
    const w = execution.request(plan, {
      world: {
        onPublished({ outputs }) {
          published.push(...outputs.map((o) => o.world.id))
        },
      },
    })
    try {
      const failed = await host.openTogether([w, execution.request(job, { policy: fixed })])
      assert.equal(failed.ok, false)
      assert.deepEqual(published, [])
      released(host)
      assert.equal(host.inspect().idle, 0)
      const [batch, worlds] = take(await host.openTogether([execution.request(job), w]))
      assert.deepEqual([batch.decision().actual, worlds.decision().actual], [0, 0])
      assert.deepEqual(published, ids)
      assert.equal(take(await batch.advance(rows(1))).publication, 1)
      await Promise.all([batch.close(), worlds.close()])
      released(host)
    } finally {
      await host.close()
    }
  },
)

test('a world-only worker allows automatic Execution fallback at hello', four, async () => {
  const entry = new URL('./multicore/village-worker.ts', import.meta.url)
  const { host, job } = setup(false, node.workers(entry))
  let published = 0
  const w = execution.request(plan, { world: { onPublished: () => published++ } })
  try {
    const strict = await host.openTogether([w, execution.request(job, { policy: fixed })])
    assert(!strict.ok)
    assert.equal(strict.error.code, 'execution.unsupported')
    assert.deepEqual(strict.error.path, ['requests', 1])
    assert.equal(published, 0)
    released(host)
    const single = take(await host.open(job))
    assert.equal(single.decision().fallback, 'installation')
    assert.equal(single.decision().cause?.code, 'execution.unsupported')
    assert.equal(single.decision().actual, 0)
    assert.equal(take(await single.advance(rows(1))).publication, 1)
    await single.close()
    assert.equal(single.decision().learning, 'fallback')
    const [batch, worlds] = take(await host.openTogether([execution.request(job), w]))
    assert.deepEqual([batch.decision().actual, worlds.decision().actual], [0, 0])
    assert.equal(published, 1)
    assert.equal(take(await batch.advance(rows(1))).publication, 1)
    await Promise.all([batch.close(), worlds.close()])
    released(host)
  } finally {
    await host.close()
  }
})

test('an unsupported installation after a successful hello is not retried locally', four, async () => {
  const pool = createCpuPool(2, 2 ** 20, (_, receive, fail) => {
    const handle = responder(
      {
        execution() {
          throw new EngineFault(issue('execution.unsupported', { context: { workerPhase: 'hello' } }))
        },
      },
      receive,
    )
    return {
      send(message) {
        void handle(message).catch(fail)
      },
      async terminate() {},
    }
  })
  const { host, job } = setup(false, node.borrow(pool))
  try {
    const result = await host.open(job)
    assert(!result.ok)
    assert.equal(result.error.code, 'execution.unsupported')
    released(host)
  } finally {
    await host.close()
    await pool.close()
  }
})

test('startup failure holds sibling world outputs until the entire group is ready', four, async () => {
  const { host } = setup()
  const observed: number[] = []
  const onPublished = () => {
    observed.push(1)
  }
  try {
    // The second install succeeds, then the initial command journal cannot
    // be committed. A serial retry would execute that command twice.
    const failed = await host.openTogether([
      execution.request(plan, { world: { onPublished } }),
      execution.request(plan, { world: { onPublished, limits: { journalBytes: 1 } } }),
    ])
    assert(!failed.ok)
    assert.deepEqual(observed, [])
    released(host)
    assert.equal(host.inspect().idle, 0)
    const next = take(await host.open(execution.request(plan, { world: { onPublished } })))
    assert.deepEqual(observed, [1])
    await next.close()
    released(host)
  } finally {
    await host.close()
  }
})

test('adaptive observations count actual grouped clock progress and ignore queries', four, async () => {
  const { host } = setup()
  try {
    const initial = take(await host.open(plan))
    assert.equal(initial.decision().actual, 4)
    take(await initial.dispatch({ verb: 'observe' }))
    take(await initial.dispatch({ verb: 'execute', operation: runtime.advance(0) }))
    await initial.close()
    assert.equal(initial.decision().learning, 'empty')
    const next = take(await host.open(plan))
    assert.equal(next.decision().actual, 4)
    take(await next.dispatch(step))
    await next.close()
    assert.equal(next.decision().learning, 'observed')
    const local = take(await host.open(plan))
    assert.equal(local.decision().actual, 0)
    await local.close()
    released(host)
  } finally {
    await host.close()
  }
})

test(
  'pre-cancelled work and host shutdown do not leak owners or feed adaptive learning',
  four,
  async () => {
    const { host } = setup()
    try {
      const live = take(await host.open(plan))
      const before = live.execution().lastPublished
      const aborted = await live.dispatch(step, { signal: AbortSignal.abort() })
      assert(!aborted.ok)
      assert.equal(live.execution().lastPublished, before)
      await live.close()
      assert.equal(live.decision().learning, 'failure')
      assert.equal(host.inspect().idle, 0)
      const pending = host.open(plan)
      const closing = host.close()
      assert.equal(host.close(), closing)
      assert.equal((await pending).ok, false)
      await closing
      released(host)
      assert.equal((await host.open(plan)).ok, false)
    } finally {
      await host.close()
    }
  },
)

for (const [name, rule, lanes] of [
  ['round robin', cpu.roundRobin(), [0, 1, 0, 1, 0, 1]],
  ['balanced', cpu.balance(), [0, 0, 1, 0, 1, 0]],
] as const)
  test(
    'six weighted owners preserve tickets and submissions through a 60/120 restart: ' + name,
    {
      skip: availableParallelism() < 3 && 'two allocatable worker slots required',
    },
    async () => {
      const weights = [9, 1, 7, 1, 5, 1]
      const adapter = seriesAdapter()
      const { document, registry } = seriesSource(input, adapter)
      const compiled = take(execution.compileExecution(document, registry))
      const host = execution.host(
        project,
        node.workers(worker, cpu.reuse()),
        execution.adapters(adapter),
      )
      const serial = execution.host(execution.policy(cpu.serial()), execution.adapters(adapter))
      let resume: execution.ExecutionBatchSnapshot | undefined
      try {
        for (const generation of [1, 2]) {
          const owners = lanes.map((lane, i) => ({
            scope: { id: 'lane' + lane + '_' + i, generation },
            config: i + 1,
          }))
          const job = execution.batch(compiled, adapter.registration, owners)
          const real = take(
            await host.open(
              execution.request(job, {
                policy: execution.policy(cpu.fixed(2), rule),
                workload: { key: 'six', weights },
                ...(resume && { resume }),
              }),
            ),
          )
          const local = take(await serial.open(execution.request(job, resume ? { resume } : {})))
          assert.deepEqual(real.decision().placement, lanes)
          assert.equal(real.decision().reused, generation === 2 ? 2 : 0)
          for (let publication = 1; publication <= 60; publication++) {
            const seq = (generation - 1) * 60 + publication
            const requests = owners.map(({ scope }) => ({
              scope,
              clock: 'sample',
              seq,
              through: seq * 1_000_000,
              inputs: [],
              cuts: {},
            }))
            if (seq % 2) requests.reverse()
            const remote = take(await real.advance(requests))
            assert.equal(remote.publication, publication)
            assert.deepEqual(remote, take(await local.advance(requests)))
            assert.deepEqual(
              remote.rows.map((r) => r.scope),
              requests.map((r) => r.scope),
            )
          }
          resume = take(await real.checkpoint())
          assert.deepEqual(resume, take(await local.checkpoint()))
          assert.deepEqual(
            resume.sessions.map((s) => s.scope),
            owners.map((s) => s.scope),
          )
          assert(resume.sessions.every((s) => s.lastSeq === 60 * generation))
          assert.equal(real.decision().activeSlots, 2)
          await Promise.all([real.close(), local.close()])
          released(host)
          const stale = await host.open(execution.request(job, { resume }))
          assert(!stale.ok)
          assert.equal(stale.error.code, 'execution.generation')
          released(host)
        }
      } finally {
        await Promise.all([host.close(), serial.close()])
      }
    },
  )

test(
  'one invalid resume vetoes automatic fallback regardless of the failing installation order',
  four,
  async () => {
    const { host, job } = setup(true)
    try {
      const live = take(await host.open(plan, fixed))
      const resume = await live.checkpoint()
      await live.close()
      const restored = execution.request(plan, { world: { resume, coLocate: [['A', 'B']] } })
      // The worker lacks this series registration. Its recoverable error cannot
      // hide two incompatible saved locations on the world side.
      const missing = execution.request(job)
      for (const group of [
        [restored, missing],
        [missing, restored],
      ] as const) {
        const opened = await host.openTogether(group)
        assert(!opened.ok)
        assert.equal(opened.error.code, 'world.snapshot')
        assert.deepEqual(opened.error.path, ['requests', group.indexOf(restored), 'resume', 'locations'])
        released(host)
      }
    } finally {
      await host.close()
    }
  },
)

for (const kind of ['world', 'batch', 'latency'] as const) {
  test('adaptive first reuse compares real ports once for ' + kind, four, async (t) => {
    // Hold the host clock still during I/O and price one accepted command per
    // session deterministically. The worker, installation and lease are real.
    let ms = 1
    t.mock.method(performance, 'now', () => ms)
    const { host, job } = setup()
    const latency = kind === 'latency'
    const rule = latency ? execution.policy(cpu.lowLatency()) : undefined
    const seen: execution.Decision[] = []
    try {
      for (const cost of [100, 70, 40, 20, 40, 20]) {
        if (kind === 'world') {
          const session = take(await host.open(plan))
          const work = session.dispatch(step)
          ms += cost
          take(await work)
          await session.close()
          seen.push(session.decision())
        } else {
          const session = take(await host.open(job, rule))
          const work = session.advance(rows(1))
          ms += cost
          take(await work)
          await session.close()
          seen.push(session.decision())
        }
        released(host)
        assert.equal(host.inspect().idle, 4)
      }
      assert.deepEqual(
        seen.map((s) => s.actual),
        latency ? [4, 0, 2, 2, 2, 2] : [4, 0, 2, 4, 2, 4],
      )
      assert.deepEqual(
        seen.map((s) => s.launched),
        [4, 0, 0, 0, 0, 0],
      )
      assert.equal(seen[3].reason, latency ? 'hold' : 'warm')
      assert.equal(seen[2].scores[4], 100_000)
      assert.equal(seen[3].scores[4], latency ? 100_000 : 20_000)
      assert.equal(seen[3].winner, 2)
      assert.equal(seen[4].winner, latency ? 2 : 4)
    } finally {
      await host.close()
      assert.equal(host.inspect().idle, 0)
    }
  })
}
