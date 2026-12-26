import assert from 'node:assert/strict'
import test from 'node:test'
import { openExecutionGroup, openExecutionHost } from '../packages/engine/src/hosting'
import type { Owner, Plan, Program, Stamp } from '../packages/engine/src/hosting/execution-port'
import type { Result } from '../packages/engine/src/result'
import { available, exercise, get } from './world-hosting/h2-execution'

const optional = { skip: available ? false : 'optional Execution runtime absent' }
const query = { id: 1, through: 100000 }

// Enumerate each period from the origin using integer division. Coincident
// deadlines change several counters but produce a single committed state.
function expected(id: string, through: number) {
  const scope = { id, generation: 1 }
  const jobs = new Map<number, string[]>()
  for (const hz of [120, 60, 10]) {
    for (let n = 1n; ; n++) {
      const at = Number((2_000_000n * n + BigInt(hz)) / (2n * BigInt(hz)))
      if (at > through) break
      jobs.set(at, [...(jobs.get(at) ?? []), 'step' + hz])
    }
  }
  const counts: Record<string, number> = { step120: 0, step60: 0, step10: 0 }
  return [...jobs]
    .sort(([a], [b]) => a - b)
    .map(([at, keys], index) => {
      for (const key of keys) counts[key]++
      const score = {
        scope,
        source: ['arena', 'step120', 'score'],
        clock: 'sim',
        at,
        revision: counts.step120,
      }
      return { scope, tick: index + 1, at, state: { ...counts }, outputs: [score], stopped: false }
    })
}

type Commit = ReturnType<Owner['read']> & { outputs: readonly Stamp[] }
type Observable = Owner & { subscribe(callback: (commit: Commit) => void): () => void }

// Subscribe at the trusted factory so retained replies cannot masquerade as
// new deliveries. No owner handle escapes to the controller.
async function observe() {
  const { runtime, room } = await exercise()
  const deliveries: Commit[] = []
  const factory = {
    ...runtime,
    openExecutionWorld(plan: Plan, program: Program) {
      const result: Result<Observable> = runtime.openExecutionWorld(plan, program)
      if (result.ok)
        result.value.subscribe((commit) => {
          deliveries.push(commit)
          if (commit.tick === 1) throw Error('receiver fault after delivery')
        })
      return result
    },
  }
  return { factory, room, deliveries }
}

test(
  'H2-D · one-shot and resumed scores match actual publications even after a receiver fault',
  optional,
  async () => {
    const reference = expected('Match', query.through)
    assert.equal(reference.length, 12)
    assert.deepEqual(reference.at(-1)!.state, { step120: 12, step60: 6, step10: 1 })
    const direct = await observe()
    const spec = direct.room('Match')
    const owner = get(direct.factory.openExecutionWorld(spec.plan, spec.program))
    try {
      const request = { seq: 1, clock: spec.clock, through: query.through }
      const report = get(owner.advance(request))
      assert.equal(report.notices.flatMap((notice) => notice.turn).length, 19)
      assert.deepEqual(get(owner.advance(request)).notices, [])
      assert.deepEqual(direct.deliveries, reference)
    } finally {
      owner.dispose()
    }

    for (const budget of [12, 1]) {
      const { factory, room, deliveries } = await observe()
      const host = get(openExecutionHost(factory, { ...room('Match'), history: 1 }))
      try {
        const head = get(host.submit(query, budget))
        assert.deepEqual(deliveries, reference.slice(0, budget))
        if (budget === 1) {
          assert.deepEqual(head, { id: 1, tick: 1, at: 8333, status: 'pending' })
          const changed = host.submit({ ...query, channel: 'other' })
          assert.ok(!changed.ok && changed.error.code === 'hosting.conflict')
          assert.deepEqual(get(host.submit(query)), head)
          assert.deepEqual(get(host.resume(1, 0)), head)
          assert.equal(deliveries.length, 1)
        }
        const done = get(host.resume(1, 12 - budget))
        assert.equal(done.status, 'completed')
        assert.deepEqual(
          done.commits,
          reference.map(({ tick, at, outputs }) => ({
            tick,
            at,
            outputs: [{ port: 'score', revision: outputs[0].revision }],
          })),
        )
        assert.deepEqual(get(host.submit(query)), done)
        assert.deepEqual(get(host.lookup(query)), done)
        assert.deepEqual(get(host.resume(1)), done)
        assert.deepEqual(get(host.inspect()).warnings, ['world.observer'])
        assert.deepEqual(deliveries, direct.deliveries)
      } finally {
        get(host.close())
      }
    }
  },
)

// At 100 ms all three units are due. An error at any position must also
// discard the prepared portion of this instant, including its score.
const simultaneous = ['step120', 'step60', 'step10']
for (const [index, target] of simultaneous.entries()) {
  test(
    `H2-E · ${target} fails at 100 ms, no publication or retry of the failed instant`,
    optional,
    async () => {
      const attempts: string[] = []
      const { factory, room, deliveries } = await observe()
      const fail = (key: string, at: number) => {
        if (at !== 100000) return
        attempts.push(key)
        if (key === target) throw Error('preparation failed')
      }
      const failure = { at: 100000, path: ['arena', target], code: 'world.prepare' }
      const prefix = expected('A', 99999)
      const host = get(openExecutionHost(factory, { ...room('A', false, fail), history: 1 }))
      try {
        const head = get(host.submit(query, 11))
        assert.deepEqual(head, { id: 1, tick: 11, at: 91667, status: 'pending' })
        const reply = get(host.resume(1, 1))
        assert.equal(reply.status, 'failed')
        assert.deepEqual([reply.tick, reply.at, reply.failedAt], [11, 91667, 100000])
        assert.equal(reply.commits.length, 11)
        assert.deepEqual(get(host.submit(query)), reply)
        assert.deepEqual(get(host.resume(1)), reply)
        assert.deepEqual(get(host.inspect()).failure, failure)
        assert.deepEqual(deliveries, prefix)
        assert.deepEqual(attempts, simultaneous.slice(0, index + 1))
      } finally {
        get(host.close())
      }

      attempts.length = 0
      deliveries.length = 0
      const rooms = [room('B'), room('A', false, fail)]
      const group = get(openExecutionGroup(factory, { source: 'virtual', rooms }))
      try {
        const frame = { seq: 1, through: 100000 }
        const head = get(group.sample(frame, 2))
        const tail = get(group.drain())
        const failed = tail.find((row) => row.id === 'A')!
        assert.deepEqual([failed.tick, failed.at, failed.failedAt], [11, 91667, 100000])
        assert.equal(failed.commits.length, 10)
        const last = get(group.inspect('A'))
        assert.deepEqual(last.failure, failure)
        assert.deepEqual(last.state, prefix.at(-1)!.state)
        assert.deepEqual(get(group.sample(frame)), head)
        assert.ok(get(group.drain()).every((row) => !row.commits.length))
        const next = get(group.sample({ seq: 2, through: 200000 }))
        assert.deepEqual(
          next.map((row) => [row.id, row.tick, row.commits.length]),
          [
            ['B', 24, 12],
            ['A', 11, 0],
          ],
        )
        assert.deepEqual(get(group.inspect('A')), last)
        assert.deepEqual(attempts, simultaneous.slice(0, index + 1))
        assert.deepEqual(
          deliveries.filter((c) => c.scope.id === 'A'),
          prefix,
        )
        assert.deepEqual(
          deliveries.filter((c) => c.scope.id === 'B'),
          expected('B', 200000),
        )
      } finally {
        get(group.close())
      }
    },
  )
}
