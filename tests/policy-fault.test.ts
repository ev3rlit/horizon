import { availableParallelism } from 'node:os'
import assert from 'node:assert/strict'
import test from 'node:test'
import * as cpu from '../packages/engine/src/cpu/index.js'
import * as node from '../packages/engine/src/cpu/node.js'
import { createCpuPool } from '../packages/engine/src/cpu/internal.js'
import { responder } from '../packages/engine/src/cpu/endpoint.js'
import * as execution from '../packages/engine/src/execution/index.js'
import type { Result } from '../packages/engine/src/result.js'
import { seriesAdapter, seriesSource } from './fixtures/execution/series.js'

const entry = new URL('./policy-port-worker.ts', import.meta.url)
const slots = { skip: availableParallelism() < 3 && 'two allocatable worker slots required' }
const fixed = execution.policy(cpu.fixed(2))
function take<T>(value: Result<T>) {
  if (!value.ok) assert.fail(JSON.stringify(value.error))
  return value.value
}
function setup(id = 'A', config = 1, pool?: cpu.CpuPool) {
  const adapter = seriesAdapter()
  const owners = [id, 'B'].map((id, i) => ({
    scope: { id, generation: 1 },
    config: i === 0 ? config : 2,
  }))
  const source = seriesSource(owners, adapter)
  const job = execution.batch(
    take(execution.compileExecution(source.document, source.registry)),
    adapter.registration,
    owners,
  )
  const host = execution.host(
    execution.policy(cpu.limit(2)),
    pool ? node.borrow(pool) : node.workers(entry, cpu.reuse()),
    execution.adapters(adapter),
  )
  const rows = owners.map(({ scope }) => ({
    scope,
    seq: 1,
    clock: 'sample',
    through: 1_000_000,
    inputs: [] as const,
    cuts: {},
  }))
  return { job, host, rows }
}

test('platform tokens cannot be serialized as registered policy parameters', () => {
  assert.throws(() => cpu.algorithm('budget', 1, { binding: node.workers(entry) }), /policy.invalid/)
})

test(
  'a fault refunds the scope and ends the writer before explicit close, exactly once',
  slots,
  async () => {
    const { job, host, rows } = setup()
    try {
      const b = take(await host.open(job))
      const abort = new AbortController()
      const advance = b.advance(rows, { signal: abort.signal })
      abort.abort()
      const r = await advance
      assert(!r.ok)
      assert.equal(r.error.code, 'execution.cancelled')
      assert.equal(b.execution().state, 'faulted')
      assert.equal(host.inspect().used, 0)
      assert.equal(host.inspect().idle, 0)
      assert.equal(b.decision().learning, 'failure')
      const next = take(await host.open(job))
      assert.equal(next.decision().actual, 2)
      assert.equal(next.decision().learning, 'pending')
      await Promise.all([b.close(), b.close()])
      assert.equal(b.execution().state, 'closed')
      const refused = await host.open(job, fixed)
      assert(!refused.ok)
      assert.equal(refused.error.code, 'policy.capacity')
      assert.equal(take(await next.advance(rows)).publication, 1)
      await next.close()
      assert.equal(next.decision().learning, 'observed')
      await take(await host.open(job, fixed)).close()
    } finally {
      await host.close()
    }
  },
)

for (const retry of [false, true])
  test('a published failure never trains adaptive selection, retry=' + retry, slots, async () => {
    const { job, host, rows } = retry ? setup('retry') : setup('A', -1)
    try {
      const b = take(await host.open(job))
      const result = take(await b.advance(rows))
      assert.equal(result.publication, 1)
      const receipt = result.rows[0].report.notices[0].receipt
      assert(receipt.status === 'failed')
      assert.equal(receipt.retry, retry)
      assert.equal(result.rows[1].report.notices[0].receipt.status, 'committed')
      if (retry) {
        const again = take(await b.advance([rows[0]]))
        assert.equal(again.publication, 2)
        assert.equal(again.rows[0].report.notices[0].receipt.status, 'committed')
      }
      await b.close()
      assert.deepEqual(b.decision().scores, {})
      assert.equal(b.decision().learning, 'failure')
      const next = take(await host.open(job))
      assert.equal(next.decision().actual, 2)
      await next.close()
    } finally {
      await host.close()
    }
  })

test(
  'an unconfirmed shutdown keeps the project charged even when other slots are free',
  { skip: availableParallelism() < 5 && 'two occupied plus two spare slots required' },
  async () => {
    const pool = createCpuPool(4, 2 ** 20, (_, receive, fail) => {
      const handle = responder({ execution: execution.executionWorker([seriesAdapter()]) }, receive)
      return {
        send(data) {
          void handle(data).catch(fail)
        },
        async terminate() {
          throw new Error('termination not confirmed')
        },
      }
    })
    const { job, host, rows } = setup('A', 1, pool)
    try {
      const b = take(await host.open(job))
      const abort = new AbortController()
      const work = b.advance(rows, { signal: abort.signal })
      abort.abort()
      assert.equal((await work).ok, false)
      assert.equal(pool.inspect().retiring, 2)
      await assert.rejects(b.close(), /termination not confirmed/)
      const refused = await host.open(job, fixed)
      assert(!refused.ok)
      assert.equal(refused.error.code, 'policy.capacity')
    } finally {
      await host.close()
      await assert.rejects(pool.close(), /termination not confirmed/)
    }
  },
)

for (const unconfirmed of [false, true])
  test(
    'bad batch release retains the publication and slot, termination failure=' + unconfirmed,
    slots,
    async () => {
      let damaged = true
      let starts = 0
      const pool = createCpuPool(2, 2 ** 20, (slot, receive, fail) => {
        starts++
        const worker = execution.executionWorker([seriesAdapter()])
        const handle = responder(
          {
            execution: async (packet, index) => {
              const reply = (await worker(packet, index)) as { phase: string; previous: number }
              if (damaged && slot === 1 && reply.phase === 'release') return { ...reply, previous: -1 }
              return reply
            },
          },
          receive,
          true,
        )
        return {
          send(data) {
            void handle(data).catch(fail)
          },
          async terminate() {
            if (unconfirmed && slot === 1) throw Error('termination not confirmed')
          },
        }
      })
      const { job, host, rows } = setup('A', 1, pool)
      try {
        const b = take(await host.open(job))
        assert.equal(take(await b.advance(rows)).publication, 1)
        await assert.rejects(b.close(), (error) => {
          const detail = JSON.parse(JSON.stringify(error))
          assert.equal(detail.code, 'policy.cleanup')
          assert.equal(detail.cause.code, 'execution.workerProtocol')
          const { slot, generation, lease, lastPublished, retirement } = detail.context
          assert.equal(slot, 1)
          assert.equal(lastPublished, 1)
          assert(lease > 0 && generation > 0)
          assert.equal(!!retirement, unconfirmed)
          return true
        })
        assert.equal(b.decision().learning, 'cleanup')
        assert.equal(host.inspect().idle, 0)
        damaged = false
        if (unconfirmed) {
          assert.equal(pool.inspect().retiring, 1)
          assert.equal((await host.open(job, fixed)).ok, false)
        } else {
          const next = take(await host.open(job, fixed))
          assert.equal(starts, 4)
          assert.equal(take(await next.advance(rows)).publication, 1)
          await next.close()
        }
      } finally {
        await host.close()
        if (unconfirmed) await assert.rejects(pool.close(), /termination not confirmed/)
        else await pool.close()
      }
    },
  )
