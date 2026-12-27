import assert from 'node:assert/strict'
import test from 'node:test'
import { openExecutionGroup } from '../packages/engine/src/hosting'
import { available, exercise } from './world-hosting/h2-execution'
import { shops, take } from './world-hosting/h2-fixed'
import { boundary, fixedPartitions, pending } from './world-hosting/h2-partition'
import { turnPartitions } from './world-hosting/h2-turns'

const optional = { skip: available ? false : 'optional Execution runtime absent' }

test('H2-A · a retry does not spend the next room’s turn under an odd shared cap', () => {
  const rooms = shops('virtual', {}, ['B', 'A'])
  try {
    const sample = { source: 'virtual', seq: 1, atUs: 100000 } as const
    const limits = { maxSteps: 3 }
    const first = take(rooms.sample(sample, limits))
    assert.deepEqual(Object.fromEntries(first.rooms.map((r) => [r.roomId, r.steps])), { A: 2, B: 1 })
    assert.deepEqual(take(rooms.sample(sample, limits)), first)
    const next = take(rooms.drain(limits))
    assert.deepEqual(
      next.rooms.map((r) => r.steps),
      [3, 3],
    )
  } finally {
    take(rooms.close())
  }
})

test('H2-A · sample size, room order, polling and pause position vary independently', () => {
  const { runs } = fixedPartitions()
  assert.deepEqual(
    runs.oneStep.reports[0].points.map((p) => [p.remaining, p.lagUs, p.overdueUs]),
    [
      [11, 91667, 83333],
      [12, 100000, 91667],
    ],
  )
  assert.deepEqual(
    runs.ten.reports.map((r) => r.points[0].lagUs),
    [1667, 3333, 5000, 6667, 0, 1667, 3333, 5000, 6667, 0],
  )
})

test(
  'H2-D/E · job counts, distinct instants, score delivery and failure position match direct execution',
  optional,
  async () => {
    const { direct, manual, automatic, failure } = await turnPartitions()
    assert.equal(direct.jobs.length, 19)
    assert.equal(direct.commits.length, 12)
    assert.deepEqual(
      manual.map((r) => r.ticks),
      [[12], [1, 12], Array.from({ length: 12 }, (_, i) => i + 1)],
    )
    assert.deepEqual(
      automatic.oneStep.map((r) => r.jobs),
      [1, 3, 4, 6, 7, 9, 10, 12, 13, 15, 16, 19],
    )
    assert.deepEqual(
      automatic.ten.map((r) => r.tick),
      [1, 2, 3, 4, 6, 7, 8, 9, 10, 12],
    )
    assert.deepEqual(
      Object.values(failure).map((r) => r.firstFailureCall),
      [1, 2, 3, 1],
    )
  },
)

test(
  'H2-A/D · the two schedulers agree on 2000 seeded funding, pause and budget boundaries',
  optional,
  async () => {
    const { runtime, room } = await exercise()
    const ids = ['A', 'B']
    let seed = 71
    const draw = (n: number) => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
      return Math.floor((seed * n) / 2 ** 32)
    }
    for (let run = 0; run < 80; run++) {
      const paused = [false, false],
        active = [0, 0]
      let through = 0
      const samples = Array.from({ length: 25 }, (_, i) => {
        const delta = draw(5) ? draw(25000) : 0
        through += delta
        for (const [j, stopped] of paused.entries()) if (!stopped) active[j] += delta
        const before = paused.slice()
        const seat = draw(6)
        const changes: { pause?: string[]; resume?: string[] } = {}
        if (seat < ids.length) {
          changes[paused[seat] ? 'resume' : 'pause'] = [ids[seat]]
          paused[seat] = !paused[seat]
        }
        return {
          seq: i + 1,
          through,
          cap: draw(6),
          changes,
          before,
          after: paused.slice(),
          elapsed: active.slice(),
        }
      })
      const fixed = shops('virtual', {}, ids)
      const points: number[][][] = []
      try {
        let ticks = [0, 0]
        for (const { seq, through, changes, elapsed, cap, before, after } of samples) {
          const where = 'fixed run ' + run + ' sample ' + seq
          const report = take(
            fixed.sample({ source: 'virtual', seq, atUs: through, ...changes }, { maxSteps: cap }),
          )
          const due = elapsed.map((us, i) => pending(us, ticks[i]).remaining)
          // Pause changes take effect after this sample's work. A paused
          // owner with older debt can have no work scheduled until it resumes.
          const eligible = due.reduce((sum, n, i) => sum + (before[i] ? 0 : n), 0)
          const next = report.rooms.map((r) => r.steps)
          assert.equal(next[0] + next[1] - ticks[0] - ticks[1], Math.min(cap, eligible), where)
          points.push(
            report.rooms.map((r, i) => {
              assert.equal(r.elapsedUs, elapsed[i], where)
              assert.equal(r.paused, after[i], where)
              assert.equal(r.positionUs, boundary(r.steps), where)
              assert.ok(r.steps >= ticks[i] && r.steps <= ticks[i] + due[i], where)
              return [r.elapsedUs, r.steps, r.positionUs]
            }),
          )
          ticks = next
        }
      } finally {
        take(fixed.close())
      }
      const group = take(
        openExecutionGroup(runtime, { source: 'virtual', rooms: ids.map((id) => room(id)) }),
      )
      try {
        for (const [i, { seq, through, cap, changes }] of samples.entries()) {
          const result = take(group.sample({ seq, through, ...changes }, cap))
          assert.deepEqual(
            result.map((r) => [r.elapsed, r.tick, r.at]),
            points[i],
            'Execution run ' + run + ' sample ' + seq,
          )
        }
        take(group.sample({ seq: 26, through, resume: ids.filter((_, i) => paused[i]) }))
        for (const [i, r] of take(group.drain()).entries()) {
          assert.equal(r.elapsed, active[i])
          assert.equal(pending(r.elapsed, r.tick).remaining, 0)
        }
      } finally {
        take(group.close())
      }
    }
  },
)
