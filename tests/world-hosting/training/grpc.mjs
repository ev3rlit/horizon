// Run from the repository root with node --import tsx tests/world-hosting/training/grpc.mjs
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { listenTraining } from '../../../packages/hosting-grpc/server.mjs'
import { compileNetwork } from '../../../packages/engine/src/network/index.ts'
import { ref } from '../../../packages/engine/src/composition/index.ts'
import { duel } from '../duel.ts'
import { take } from '../h2-fixed.ts'
import { duelPool, space } from './duel.ts'

// Direct oracle: game events, no host, no RPC and no training reward helper.
function direct() {
  const engine = compileNetwork(duel(false, [8, 10])).game.create({ seed: 71 })
  const fields = space.fields.map((name) => ref(...name.split('.')))
  const points = []
  try {
    let tick = 0
    for (const move of [1, 0, -1, 0]) {
      const start = tick
      const at = engine.tick
      let dealt = 0,
        received = 0
      for (let n = 0; n < 12; n++) {
        take(engine.trySend('walk', move, 'Walker'))
        if (!tick) take(engine.trySend('duelHit', { arrowAda: 1, arrowBo: 2 }, 'duelHit'))
        if (tick === 36) take(engine.trySend('arrowAda', 1, 'Bo'))
        engine.advanceToTick(Math.round((++tick * 1e6) / 120))
        dealt = (points.at(-1)?.observation[4] ?? 10) - engine.read(fields[4])
        received = (points.at(-1)?.observation[1] ?? 8) - engine.read(fields[1])
        if (engine.read(fields[4]) === 0) break
      }
      const observation = fields.map((f) => engine.read(f))
      const live = observation[4] > 0
      const fire = live && engine.tick >= observation[3] && observation[2] >= 3
      points.push({
        observation,
        mask: [
          live,
          live,
          live,
          fire,
          fire,
          fire,
          live,
          live && engine.tick >= observation[6] && observation[5] >= 3,
        ],
        reason: live ? 'decision' : 'victory',
        ticks: tick - start,
        atUs: engine.tick,
        reward: Number(!live) + (dealt - received) / 100 - (engine.tick - at) / 1e8,
      })
    }
    return points
  } finally {
    engine.dispose()
  }
}

async function checkOpenLimit(python, program) {
  // A 192-byte Open is valid on both servers. The four-token reply takes 278 bytes.
  for (const maxBytes of [277, 278]) {
    const { sessions, stats } = duelPool()
    const service = await listenTraining(sessions, { maxBytes })
    try {
      const port = service.address.split(':')[1]
      await promisify(execFile)(python, ['-B', program, port, '--open-limit', String(maxBytes)], {
        timeout: 15000,
      })
      assert.deepEqual(
        [stats.resets, stats.decisions, stats.ticks],
        maxBytes === 278 ? [4, 1, 12] : [0, 0, 0],
      )
    } finally {
      const remaining = stats.leases
      await service.close()
      assert.equal(remaining, 0, 'unreachable leases before server shutdown at ' + maxBytes + ' bytes')
    }
  }
  console.log('H6-C  OpenSession response limit 277/278 bytes, no outstanding leases')
}

const reference = direct()
let barrier, release, before, alarm
const { sessions, stats } = duelPool(() => barrier)
let dropped,
  first,
  pending = false
const single = []
let selectiveReset
const host = await listenTraining({
  ...sessions,
  getResult(q) {
    const result = sessions.getResult(q)
    if (q.request === 42 && result.ok && result.value.status === 'pending') {
      assert.deepEqual(stats, before)
      pending = true
      clearTimeout(alarm)
      release()
      barrier = undefined
    }
    return result
  },
  async resetBatch(q) {
    const result = await sessions.resetBatch(q)
    if (q.request === 43 && result.ok) {
      assert.equal(stats.decisions, dropped.decisions)
      assert.equal(stats.ticks, dropped.ticks)
      assert.equal(stats.reward, dropped.reward)
      assert.equal(stats.resets, dropped.resets + 1)
      selectiveReset = result.value.rows
    }
    return result
  },
  async stepBatch(q) {
    if (q.request === 42 && !dropped && !barrier) {
      before = { ...stats }
      barrier = new Promise((done) => {
        release = done
      })
      // Only a real Python GetResult should release the three reserved rows.
      // Bound teardown even when the client is killed before it can query.
      alarm = setTimeout(release, 8000)
    }
    const result = await sessions.stepBatch(q)
    if (result.ok && q.request <= 5) {
      assert.deepEqual(result.value.rows[0].point, reference[single.length])
      single.push(...result.value.rows)
    }
    if (result.ok && q.request === 42 && !dropped) {
      dropped = { ...stats }
      first = result.value
      assert.deepEqual(
        [stats.decisions - before.decisions, stats.ticks - before.ticks, stats.resets - before.resets],
        [3, 25, 0],
      )
      assert.deepEqual(
        first.rows.map((r) => r.point),
        [
          {
            observation: [0, 8, 7, 0, 10, 7, 0],
            mask: Array(8).fill(true),
            reason: 'decision',
            ticks: 12,
            atUs: 100000,
            reward: -0.001,
          },
          reference[3],
          { ...reference[0], observation: [0, 2, 4, 250000, 4, 4, 250000] },
        ],
      )
      throw Error('drop after commit')
    }
    if (result.ok && q.request === 42) {
      assert.deepEqual(stats, dropped)
      assert.deepEqual(result.value, first)
    }
    return result
  },
})
try {
  const program = fileURLToPath(new URL('./client.py', import.meta.url))
  const python = process.env.H6_PYTHON || 'python3'
  const port = host.address.split(':')[1]
  if (process.argv.includes('--serve')) {
    console.log('Listening on', host.address, '— run the test client once, then press Ctrl+C')
    await new Promise((resolve) => process.once('SIGINT', resolve))
  } else {
    await checkOpenLimit(python, program)
    // Pass only the endpoint. The child uses the protobuf service for all game data and commands.
    const { stdout } = await promisify(execFile)(python, ['-B', program, port, '--trace'], {
      timeout: 45000,
    })
    const lines = stdout.trimEnd().split('\n')
    const received = JSON.parse(lines.pop())
    console.log(lines.join('\n'))
    assert.deepEqual(received.single, single)
    assert.deepEqual(received.batch, {
      request: first.request,
      rows: first.rows,
      reset: selectiveReset[0],
      next: [2, 4, 2],
    })
    if (process.argv.includes('--trace')) console.log(JSON.stringify(received))
  }
  assert.equal(single.length, 4)
  assert.equal(selectiveReset.length, 1)
  assert.ok(pending && dropped)
  assert.equal(stats.resets, 6)
  assert.equal(stats.decisions, 13)
  assert.equal(stats.ticks, 134)
  assert.equal(stats.worlds + stats.leases, 0)
  console.log('Direct oracle and delivered results match.', stats)
} finally {
  clearTimeout(alarm)
  release?.()
  await host.close()
}
