// Replay one second on the two real execution clocks. The outer runner starts a fresh process.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { arch, cpus, platform, release, totalmem } from 'node:os'
import { createExecutionScheduler } from 'everlight-engine/worlds'
import { advance, battle, take, tape, type Match } from '../battle'
import { describe, record, type Samples } from './stats'

const warmup = 30
const count = 160
const end = 1e6
const deltas = Array.from(
  { length: 60 },
  (_, i) => (Math.round(((i + 1) * end) / 60) - Math.round((i * end) / 60)) / end,
)
const ids = ['east', 'west']
type Commit = ReturnType<Match['read']>
function direct(id: string) {
  const world = battle(id)
  const commits: Commit[] = []
  world.subscribe((c) => commits.push(c))
  advance(world, 1, 0, end)
  assert.equal(commits.length, 120)
  for (const [i, c] of commits.entries()) {
    const n = i + 1
    assert.equal(c.at, Math.round((n * end) / 120))
    assert.deepEqual(
      [c.state.physics, c.state.combat, c.state.ai, c.state.attacks, c.state.contacts],
      [n, Math.floor(n / 2), Math.floor(n / 12), n < 2 ? 0 : 1, n < 2 ? 0 : 2],
    )
  }
  world.dispose()
  return commits
}
const expected = Object.fromEntries(ids.map((id) => [id, direct(id)]))

function measure(out: Samples, cap: 3 | 4, reverse: boolean) {
  const worlds = (reverse ? ids.toReversed() : ids).map((id) => battle(id))
  const observed: Record<string, Commit[]> = { east: [], west: [] }
  for (const w of worlds) w.subscribe((c) => observed[c.scope.id].push(c))
  const scheduler = take(
    createExecutionScheduler(
      worlds.map((world) => ({
        world,
        clock: 'sim',
        time: { source: 'realtime' },
        inputs: [
          {
            scope: world.read().scope,
            clock: 'sim',
            source: ['attack'],
            at: tape.attackAt,
            revision: 1,
          },
        ],
      })),
    ),
  )
  const limit = { maxSteps: cap }
  const suffix = String(cap) + (reverse ? 'Reverse' : '')
  const reports = []
  const start = performance.now()
  for (const delta of deltas) reports.push(take(scheduler.advance(delta, 'realtime', limit)))
  record(out, 'allocate' + suffix, performance.now() - start)
  const positions = ids.map((id) => take(scheduler.inspect(id)))
  const flush = performance.now()
  const rest = take(scheduler.advance(0, 'realtime'))
  record(out, 'drain' + suffix, performance.now() - flush)
  const remaining = cap === 3 ? 60 : 0
  for (const p of positions) {
    assert.deepEqual(
      [p.steps, p.elapsed, p.position, p.deferred],
      [cap * 30, end, cap === 3 ? 750000 : end, 0],
    )
  }
  assert.equal(rest.notices.length, remaining)
  let index = 0
  for (const r of [...reports, rest]) {
    assert.equal(r.source, 'realtime')
    assert.deepEqual(r.failures, [])
    assert.equal(r.attempts.length, r === rest ? remaining : cap)
    assert.equal(r.notices.length, r.attempts.length)
    assert.ok(r.funding.every((x) => x.status === 'accepted'))
    for (const [i, id] of r.attempts.entries()) {
      assert.equal(id, ids[index % 2])
      const n = Math.floor(index / 2)
      const notice = r.notices[i]
      assert.equal(notice.receipt.status, 'committed')
      if (notice.receipt.status === 'committed') assert.deepEqual(notice.receipt.warnings, [])
      assert.equal(notice.turn[0].ticket.at, expected[id][n].at)
      assert.deepEqual(notice.outputs, expected[id][n].outputs)
      index++
    }
  }
  assert.equal(index, 240)
  assert.deepEqual(observed, expected)
  for (const w of worlds) w.dispose()
}

function pass(out: Samples) {
  for (const cap of [3, 4] as const) for (const reverse of [false, true]) measure(out, cap, reverse)
}
const cold: Samples = {},
  samples: Samples = {}
pass(cold)
if (process.argv[2] === '--check') process.exit(0)
for (let i = 0; i < warmup; i++) pass({})
global.gc?.()
const before = process.memoryUsage()
for (let i = 0; i < count; i++) pass(samples)
const after = process.memoryUsage()
const result = {
  env: {
    node: process.version,
    os: platform(),
    arch: arch(),
    release: release(),
    cpu: cpus()[0].model,
    bytes: totalmem(),
  },
  kind: 'realtime',
  tape,
  count,
  warmup,
  until: end,
  deltas,
  commits: createHash('sha256').update(JSON.stringify(expected)).digest('hex'),
  cold,
  samples,
  summary: describe(samples),
  memory: { before, after, forcedGC: !!global.gc },
}
writeFileSync(process.argv[2], JSON.stringify(result) + '\n', { flag: 'wx' })
