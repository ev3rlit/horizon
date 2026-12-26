import assert from 'node:assert/strict'
import { openExecutionGroup, openExecutionHost } from '../../packages/engine/src/hosting'
import type { Instant, Owner } from '../../packages/engine/src/hosting/execution-port'
import { available, exercise } from './h2-execution'
import { take } from './h2-fixed'
import { boundary, calls, pending, type Call } from './h2-partition'

type Runtime = Awaited<ReturnType<typeof exercise>>
const q = { id: 1, through: 100000 }
const expectedState = { step120: 12, step60: 6, step10: 1 }
const expectedJobs = Object.entries(expectedState)
  .flatMap(([id, n]) =>
    Array.from({ length: n }, (_, i) => ({ id, at: boundary(i + 1, Number(id.slice(4))) })),
  )
  .sort((a, b) => a.at - b.at)
const expected = Array.from(new Set(expectedJobs.map((job) => job.at)), (at, i) => ({
  at,
  tick: i + 1,
  outputs: [{ port: 'score', revision: i + 1 }],
}))

function track({ room }: Runtime, id = 'A') {
  const jobs: typeof expectedJobs = []
  return { spec: room(id, false, (id, at) => jobs.push({ id, at })), jobs }
}

function direct(source: Runtime) {
  const { spec, jobs } = track(source)
  const owner = take<Owner>(source.runtime.openExecutionWorld(spec.plan, spec.program))
  try {
    const request = { seq: 1, through: q.through, clock: spec.clock }
    const result = take(owner.advance(request))
    const commits = result.notices.map((n, i) => {
      assert.equal(n.receipt.status, 'committed')
      const at = n.turn[0].ticket.at
      for (const job of n.turn) assert.equal(job.ticket.at, at)
      const outputs = n.outputs.map((o) => {
        assert.deepEqual(o.scope, spec.program.scope)
        assert.equal(o.at, at)
        return { port: o.source.at(-1)!, revision: o.revision }
      })
      return { tick: i + 1, at, outputs }
    })
    assert.deepEqual(commits, expected)
    const replay = take(owner.advance(request))
    assert.deepEqual(replay.notices, [])
    assert.deepEqual(jobs, expectedJobs)
    assert.deepEqual(owner.read().state, expectedState)
    return { jobs, commits, additionalNotices: replay.notices.length }
  } finally {
    owner.dispose()
  }
}

function manual(source: Runtime, budgets: number[]) {
  const { spec, jobs } = track(source)
  const host = take(openExecutionHost(source.runtime, { ...spec, history: 2 }))
  try {
    let reply = take(host.submit(q, budgets[0]))
    const ticks = [reply.tick]
    for (const cap of budgets.slice(1)) {
      assert.equal(reply.status, 'pending')
      assert.deepEqual(take(host.submit(q)), reply)
      reply = take(host.resume(1, cap))
      ticks.push(reply.tick)
    }
    assert.equal(reply.status, 'completed')
    assert.deepEqual(reply.commits, expected)
    assert.deepEqual(take(host.lookup(q)), reply)
    assert.deepEqual(take(host.submit(q)), reply)
    assert.deepEqual(jobs, expectedJobs)
    assert.deepEqual(take(host.inspect()).state, expectedState)
    return { ticks, retained: reply.commits.length, jobs: jobs.length }
  } finally {
    take(host.close())
  }
}

function automatic(source: Runtime, schedule: Call[]) {
  const { spec, jobs } = track(source)
  const group = take(openExecutionGroup(source.runtime, { source: 'virtual', rooms: [spec] }))
  try {
    const commits: Instant[] = []
    let seq = 0
    const reports = schedule.map(({ through, cap }, i) => {
      const input = through === undefined ? undefined : { seq: ++seq, through }
      const batch = take(input ? group.sample(input, cap) : group.drain(cap))
      const row = batch[0]
      const before = jobs.length
      if (input) assert.equal(take(group.sample(input, 0)), batch)
      assert.equal(jobs.length, before)
      const due = expected.filter((c) => c.at <= row.elapsed).length - commits.length
      assert.equal(row.commits.length, Math.min(cap ?? due, due), 'budget at call ' + (i + 1))
      commits.push(...row.commits)
      assert.equal(row.tick, commits.length)
      assert.equal(row.at, boundary(row.tick))
      assert.deepEqual(commits, expected.slice(0, row.tick), 'call ' + (i + 1))
      assert.deepEqual(
        jobs,
        expectedJobs.filter((job) => job.at <= row.at),
      )
      assert.equal(row.elapsed, through ?? q.through)
      return {
        elapsedUs: row.elapsed,
        tick: row.tick,
        at: row.at,
        jobs: jobs.length,
        newScores: row.commits.length,
        ...pending(row.elapsed, row.tick),
      }
    })
    assert.deepEqual(commits, expected)
    assert.deepEqual(take(group.drain())[0].commits, [])
    assert.deepEqual(jobs, expectedJobs)
    assert.deepEqual(take(group.inspect('A')).state, expectedState)
    return reports
  } finally {
    take(group.close())
  }
}

function failure(source: Runtime, schedule: Call[], reverse = false) {
  const rooms = [source.room('A', true), source.room('B')]
  const group = take(
    openExecutionGroup(source.runtime, { source: 'virtual', rooms: reverse ? rooms.reverse() : rooms }),
  )
  try {
    const a: Instant[] = [],
      b: Instant[] = []
    let seq = 0
    let firstFailureCall = 0
    for (const [i, { through, cap }] of schedule.entries()) {
      const frame = through === undefined ? undefined : { seq: ++seq, through }
      const result = take(frame ? group.sample(frame, cap) : group.drain(cap))
      if (frame) assert.equal(take(group.sample(frame)), result)
      const row = result.find((r) => r.id === 'A')!
      if (row.failedAt !== undefined && !firstFailureCall) firstFailureCall = i + 1
      a.push(...row.commits)
      b.push(...result.find((r) => r.id === 'B')!.commits)
      assert.deepEqual(a, expected.slice(0, Math.min(row.tick, 1)))
      assert.deepEqual(b, expected.slice(0, b.length))
    }
    assert.ok(firstFailureCall > 0)
    assert.deepEqual(a, expected.slice(0, 1))
    assert.deepEqual(b, expected)
    const last = take(group.inspect('A'))
    assert.deepEqual(last.failure, { at: 16667, path: ['arena', 'step60'], code: 'world.prepare' })
    assert.deepEqual([last.tick, last.at, last.state], [1, 8333, { step120: 1, step60: 0, step10: 0 }])
    const next = take(group.sample({ seq: seq + 1, through: 200000 }))
    assert.deepEqual(next.find((r) => r.id === 'A')!.commits, [])
    assert.deepEqual(take(group.inspect('A')), last)
    const survivor = next.find((r) => r.id === 'B')!
    assert.equal(survivor.tick, 24)
    assert.deepEqual(
      survivor.commits,
      expected.map((v) => ({
        ...v,
        tick: v.tick + 12,
        at: v.at + 100000,
        outputs: [{ port: 'score', revision: v.tick + 12 }],
      })),
    )
    return {
      firstFailureCall,
      at: last.at,
      failedAt: last.failure.at,
      scores: a.length,
      sibling: [b.length, survivor.tick],
    }
  } finally {
    take(group.close())
  }
}

export async function turnPartitions() {
  const source = await exercise()
  return {
    direct: direct(source),
    manual: [[12], [1, 11], Array(12).fill(1)].map((budgets) => manual(source, budgets)),
    automatic: Object.fromEntries(
      (['once', 'ten', 'oneStep', 'first', 'zero'] as const).map((mode) => [
        mode,
        automatic(source, calls(mode)),
      ]),
    ),
    failure: {
      once: failure(source, calls('once')),
      ten: failure(source, calls('ten')),
      oneStep: failure(source, calls('oneStep', 12, 2)),
      reverse: failure(source, calls('once'), true),
    },
  }
}

if (import.meta.main) {
  if (!available) throw Error('The optional Execution runtime is required.')
  console.log(JSON.stringify(await turnPartitions()))
}
