import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { listenTraining } from '../../../packages/hosting-grpc/server.mjs'
import { duelPool } from '../training/duel.ts'
import plan from './plan.json' with { type: 'json' }

const group = plan.groups.h6
const [environments, batch] = group.cases[Number(process.argv[2])]
const check = process.argv.includes('--check')
const warmups = check ? 0 : group.warmups,
  rounds = check ? environments : group.rounds
const hostSamples = new Map()
let start,
  waiting,
  game,
  rss = 0
const { sessions, stats } = duelPool(
  () => {
    waiting ??= performance.now() - start
  },
  (ms) => {
    game += ms
  },
)
const host = await listenTraining({
  ...sessions,
  async stepBatch(q) {
    assert.equal(q.rows.length, batch)
    waiting = undefined
    game = 0
    start = performance.now()
    const result = await sessions.stepBatch(q)
    const hostMs = performance.now() - start
    assert.ok(result.ok && result.value.status === 'completed')
    assert.ok(hostMs >= game && waiting >= 0)
    rss = Math.max(rss, process.memoryUsage.rss())
    hostSamples.set(q.request, { hostMs, gameMs: game, toFirstLeaseMs: waiting })
    return result
  },
})
try {
  const client = fileURLToPath(new URL('./h6.py', import.meta.url))
  const { stdout } = await promisify(execFile)(
    process.env.H6_PYTHON || 'python3',
    ['-B', client, host.address, ...[environments, batch, warmups, rounds].map(String)],
    { timeout: 90000 },
  )
  const { samples, pythonMiB } = JSON.parse(stdout)
  assert.equal(hostSamples.size * batch, (warmups + rounds) * 4)
  assert.equal(samples.length * batch, rounds * 4)
  assert.deepEqual(
    [stats.ticks, stats.decisions, stats.resets, stats.worlds, stats.leases],
    [(warmups + rounds) * 37, (warmups + rounds) * 4, warmups + rounds, 0, 0],
  )
  for (const row of samples) {
    assert.ok(hostSamples.has(row.request))
    Object.assign(row, hostSamples.get(row.request))
    hostSamples.delete(row.request)
    // Includes both Node codecs and gRPC scheduling. This is not one-way wire latency.
    row.transportMs = (row.elapsedNs - row.encodeNs - row.decodeNs) / 1e6 - row.hostMs
    assert.ok(row.transportMs >= 0)
  }
  assert.equal(hostSamples.size * batch, warmups * 4)
  if (check) console.log('H6 response, masks, rewards, game times and release agree')
  else
    console.log(
      JSON.stringify({
        environments,
        batch,
        samples,
        rssMiB: rss / 2 ** 20,
        pythonMiB,
        verified: {
          ticks: rounds * 37,
          decisions: rounds * 4,
          leases: stats.leases,
          worlds: stats.worlds,
        },
      }),
    )
} finally {
  await host.close()
}
