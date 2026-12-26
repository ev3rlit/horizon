// Exercise actual cancelled unary RPCs. Only the test fixture uses queries
// for completed requests 41 and 39 to synchronize a deterministic cut.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { listenTraining } from '../../../packages/hosting-grpc/server.mjs'
import { duelPool } from './duel.ts'

async function disconnect(cut) {
  const reached = Promise.withResolvers(),
    release = Promise.withResolvers(),
    finished = Promise.withResolvers()
  let first,
    accepted,
    checkpoint,
    issued = 0
  const { sessions, stats } = duelPool(
    () => {
      if (cut === 'during' && first && issued++ > 0) return release.promise
    },
    () => {
      // One completed world transition, two still suspended inside the same batch.
      if (cut === 'during' && first) reached.resolve()
    },
  )
  const server = await listenTraining({
    ...sessions,
    async stepBatch(q) {
      if (q.request !== 42 || first) return sessions.stepBatch(q)
      first = { ...stats }
      try {
        if (cut === 'before') {
          reached.resolve()
          await release.promise
        }
        const r = await sessions.stepBatch(q)
        if (cut === 'after') {
          reached.resolve()
          await release.promise
        }
        accepted = { ...stats }
        return r
      } finally {
        finished.resolve()
      }
    },
    async getResult(q) {
      if (q.request === 41) {
        await reached.promise
        checkpoint = { ...stats }
      }
      if (q.request === 39) {
        release.resolve()
        await finished.promise
      }
      return sessions.getResult(q)
    },
  })
  try {
    const { stdout } = await promisify(execFile)(
      process.env.H6_PYTHON || 'python3',
      ['-B', fileURLToPath(new URL('./disconnect.py', import.meta.url)), server.address, cut],
      { timeout: 30000 },
    )
    const row = JSON.parse(stdout)
    const delta = (s) => [s.decisions - first.decisions, s.ticks - first.ticks, s.resets - first.resets]
    assert.deepEqual(
      delta(checkpoint),
      { before: [0, 0, 0], during: [1, 12, 0], after: [3, 25, 0] }[cut],
    )
    assert.deepEqual(delta(accepted), [3, 25, 0])
    assert.deepEqual(delta(stats), [3, 25, 1])
    assert.equal(stats.reward, accepted.reward)
    assert.equal(stats.worlds + stats.leases, 0)
    const reward = accepted.reward - first.reward
    assert.ok(Math.abs(row.reward - reward) < 1e-10)
    return {
      ...row,
      atCut: delta(checkpoint),
      recovered: delta(accepted),
      released: stats.leases === 0 && stats.worlds === 0,
    }
  } finally {
    release.resolve()
    reached.resolve()
    finished.resolve()
    await server.close()
  }
}
const runs = []
for (const cut of ['before', 'during', 'after']) runs.push(await disconnect(cut))
console.log(JSON.stringify(runs, null, 2))
