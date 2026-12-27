// Run in examples/spellimals against its installed package after npm run prepare-engine.
// node --input-type=module < ../../docs/features/reinforcement-learning-example/hosting.probe.mjs
import assert from 'node:assert/strict'
import { trainingSessions } from 'everlight-engine/hosting'
import { arenaSpace } from 'everlight-engine/simulation'
import { simulationPool } from 'everlight-engine/simulation/pool'

const slots = ['A', 'B', 'C', 'D']
const config = (i) => ({ seed: 47341 + i, limit: i === 1 ? 12 : 120 })
const serial = simulationPool({ capacity: 4 })
const pool = simulationPool({ capacity: 4, workers: 2 })
const frames = []
const releases = []
const failures = []
const take = (result) => {
  assert.ok(result.ok, result.error?.code)
  return result.value
}

// Compare the entire boundary except for the pool-specific world name.
function compare(frame, reference) {
  assert.deepEqual(frame, { ...reference, token: { ...reference.token, world: frame.token.world } })
}

// A minimal arena fixture for initial, decision and limit frames only.
function acquire(_, slot) {
  const i = slots.indexOf(slot)
  function capture(frame) {
    frames[i] = frame
    const { blue, red } = frame.views
    return {
      observation: [...blue.observation, ...red.observation],
      mask: [...blue.mask, ...red.mask],
      reward: frame.rewards.blue,
      ticks: frame.ticks,
      atUs: frame.atUs,
      reason: frame.reason,
    }
  }
  return {
    reset: async (seed) => capture(await pool.reset(i, { ...config(i), seed })),
    async step([blue, red]) {
      try {
        return capture(await pool.step(i, frames[i].token, { blue, red }))
      } catch (error) {
        failures.push([slot, error.message])
        throw error
      }
    },
    close: () => releases.push(pool.release(i)),
  }
}

const limits = { capacity: 4, maxRows: 4, history: 4 }
const api = take(trainingSessions(arenaSpace, limits, acquire))
const { session, tokens } = take(api.openSession({ space: arenaSpace, slots }))
const row = (token, actions = [0, 0]) => ({ token, actions })
try {
  await assert.rejects(pool.reset(0, { seed: 47341, task: 'spellimals-draft-v1' }), /simulation.config/)
  const reset = take(
    await api.resetBatch({
      session,
      request: 1,
      rows: tokens.map((token, i) => ({ token, seed: config(i).seed })),
    }),
  )
  const { threads, worlds } = pool.inspect()
  assert.equal(worlds, 4)
  assert.equal(new Set(threads).size, 2)
  assert.ok(threads.every((id) => id > 0))
  const initial = await Promise.all(slots.map((_, i) => serial.reset(i, config(i))))
  assert.deepEqual(serial.inspect().threads, [0])
  initial.forEach((frame, i) => compare(frames[i], frame))
  await assert.rejects(pool.step(0, frames[0].token, { dawn: 8 }), /simulation.action/)
  const [a, b, c, d] = reset.rows.map((r) => r.token)
  const bad = take(await api.stepBatch({ session, request: 2, rows: [row(a, [8]), row(b)] }))
  assert.equal(bad.code, 'training.shape')
  assert.deepEqual(await pool.observe(0), frames[0])
  assert.equal(pool.inspect().reused, 0)

  // Drop the response at the caller. Looking it up and retrying must not step again.
  const key = { session, request: 3 }
  const input = { ...key, rows: [d, b, a, c].map((t) => row(t, [8, 0])) }
  const running = api.stepBatch(input)
  assert.equal(take(api.getResult(key)).status, 'pending')
  take(await running)
  const done = take(api.getResult(key))
  assert.deepEqual(take(await api.stepBatch(input)), done)
  assert.equal(
    (await api.stepBatch({ ...key, rows: input.rows.toReversed() })).error.code,
    'training.conflict',
  )
  assert.equal(pool.inspect().reused, 4)
  assert.deepEqual(
    done.rows.map((r) => [r.token.slot, r.status]),
    [
      ['D', 'ready'],
      ['B', 'terminal'],
      ['A', 'ready'],
      ['C', 'ready'],
    ],
  )
  for (const [i, frame] of initial.entries()) {
    compare(frames[i], await serial.step(i, frame.token, { blue: 8, red: 0 }))
  }
  assert.deepEqual(
    [frames[0].ticks, frames[0].atUs, frames[0].input.actions.blue.skill],
    [12, 100000, 2],
  )

  const [D, B, A] = done.rows.map((r) => r.token)
  const before = [...frames]
  const again = take(await api.resetBatch({ session, request: 4, rows: [{ token: B, seed: 102 }] }))
  assert.equal(again.rows[0].token.generation, 2)
  for (const i of [0, 2, 3]) assert.deepEqual(await pool.observe(i), before[i])
  const stale = take(await api.stepBatch({ session, request: 5, rows: [row(B)] }))
  assert.equal(stale.rows[0].code, 'training.stale')
  assert.equal(api.getResult({ session, request: 1 }).error.code, 'training.expired')

  // Lose an idle worker. Recovery fences the cached pool token, not the wire token.
  await pool.terminate(0)
  const fault = { session, request: 6, rows: [row(A), row(D)] }
  const result = take(await api.stepBatch(fault))
  assert.deepEqual(failures, [['A', 'simulation.stale']])
  assert.deepEqual(
    result.rows.map((r) => r.status),
    ['unknown', 'ready'],
  )
  assert.deepEqual(take(api.getResult({ session, request: 6 })), result)
  assert.deepEqual(take(await api.stepBatch(fault)), result)
  assert.equal(pool.inspect().reused, 5)
  const quarantined = take(
    await api.resetBatch({ session, request: 7, rows: [{ token: A, seed: 102 }] }),
  )
  assert.equal(quarantined.rows[0].code, 'training.isolated')
  const generations = []
  for (const [i, frame] of frames.entries()) {
    const current = await pool.observe(i)
    const generation = frame.token.generation + (i % 2 === 0 ? 1 : 0)
    assert.deepEqual(current, { ...frame, token: { ...frame.token, generation } })
    generations.push(generation)
  }
  const { recovered } = pool.inspect()
  assert.equal(recovered, 2)
  console.log({
    worlds,
    threads,
    generations,
    recovered,
    decisions: frames.map((f) => f.token.decision),
  })
} finally {
  try {
    take(await api.closeSession(session))
    await Promise.all(releases)
    assert.equal(releases.length, 4)
    assert.equal(pool.inspect().worlds, 0)
    assert.equal(api.getResult({ session, request: 7 }).error.code, 'training.session')
  } finally {
    await Promise.all([pool.close(), serial.close()])
  }
}
for (const owner of [pool, serial]) {
  const { worlds, workers, subscriptions, queued, borrowed } = owner.inspect()
  assert.deepEqual([worlds, workers, subscriptions, queued, borrowed], [0, 0, 0, 0, 0])
}

// Optional contrast: a real server room can run a supplied module, but its interface is different.
// The store fixture imports TS sources. Start with NODE_OPTIONS='--import tsx' for this case.
if (process.argv.includes('--rooms')) {
  const { roomWorkers } = await import('everlight-engine/hosting/workers')
  const program = new URL('../../tests/world-hosting/worker-game.ts', import.meta.url)
  const rooms = roomWorkers({ program, size: 1 })
  try {
    const room = take(
      await rooms.open({ roomId: 'Probe', type: 'store', mode: 'create', recovery: 'volatile' }),
    )
    assert.equal(typeof room.reset, 'undefined')
    assert.equal(typeof room.step, 'undefined')
    assert.equal((await room.control({ kind: 'reset', seed: 47341 })).error.code, 'hosting.invalid')
    const probe = {
      protocol: 1,
      task: 'Probe',
      fields: ['stock'],
      seats: [{ name: 'player', actions: ['buy'] }],
    }
    // Deliberately bypass the TS check in JS to locate the first failed call.
    const registry = take(trainingSessions(probe, limits, () => room))
    const {
      session,
      tokens: [token],
    } = take(registry.openSession({ space: probe, slots: ['A'] }))
    try {
      const reset = async (request) =>
        take(await registry.resetBatch({ session, request, rows: [{ token, seed: 47341 }] })).rows[0]
          .code
      assert.equal(await reset(1), 'training.unknown')
      assert.equal(await reset(2), 'training.isolated')
      const state = take(await room.control({ kind: 'inspect' }))
      assert.ok(state.thread > 0)
      assert.equal(state.steps, 0)
      console.log('store room', state)
    } finally {
      take(await registry.closeSession(session))
    }
  } finally {
    await rooms.close()
  }
}
