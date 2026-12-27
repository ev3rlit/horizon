import assert from 'node:assert/strict'
import test from 'node:test'
import { Worker } from 'node:worker_threads'
import { ARENA_SPACE, Simulation } from '../../packages/engine/src/simulation/driver.ts'
import { simulationPool } from '../../packages/engine/src/simulation/pool.ts'

// Observe the real lane's checkpoint packets in this test process only. The
// public pool deliberately does not expose another owner's recovery journal.
function tap(t, beforeSend) {
  const post = Worker.prototype.postMessage
  t.mock.method(Worker.prototype, 'postMessage', function (packet, ...rest) {
    if (packet?.jobs?.[0]?.world?.startsWith('pool')) beforeSend(this, packet)
    return post.call(this, packet, ...rest)
  })
}

const idle = { blue: 0, red: 0 }
const choose = ({ views }) => ({
  blue: views.blue.mask[1] ? 1 : 3,
  red: views.red.mask[1] ? 1 : 15,
})

test('fixed serial owners agree with 2/4 workers down to the actual saved streams at each decision', async (t) => {
  const slots = Array.from({ length: 64 }, (_, i) => i)
  const checkpoints = []
  tap(t, (worker) => worker.prependOnceListener('message', (packet) => checkpoints.push(...packet.rows)))
  for (const workers of [2, 4]) {
    const pool = simulationPool({ capacity: 64, workers, checkpointEvery: 1 })
    const oracle = new Map()
    const frames = new Map()
    try {
      for (const width of [1, 16, 64]) {
        async function check(commands) {
          for (let i = 0; i < commands.length; i += width) {
            const group = commands.slice(i, i + width).reverse()
            const rows = await pool.batch(group)
            assert.deepEqual(
              rows.map((r) => r.slot),
              group.map((c) => c.slot),
            )
            assert.equal(checkpoints.length, group.length)
            const saved = new Map(checkpoints.splice(0).map((entry) => [entry.row.slot, entry.saved]))
            for (const [j, command] of group.entries()) {
              const { slot } = command,
                { value, ok, error } = rows[j]
              assert.equal(ok, true, error)
              if (!oracle.has(slot)) oracle.set(slot, new Simulation(value.token.world))
              const ref = oracle.get(slot)
              // No use of the pool's rollout, token mapping or worker batch assembler.
              const expected =
                command.kind === 'reset'
                  ? ref.reset({ ...command.config, timing: 'fixed' })
                  : ref.step(ref.observe().token, choose(ref.observe()))
              const checkpoint = ref.snapshot(),
                actual = saved.get(slot)
              const context = JSON.stringify({
                workers,
                width,
                slot,
                command,
                token: expected.token,
                tick: expected.tick,
              })
              assert.deepEqual(value, expected, context)
              assert.deepEqual(actual.frame, expected, context)
              assert.deepEqual(actual.init.streams, checkpoint.init.streams, context)
              assert.deepEqual(actual.init.settings, checkpoint.init.settings, context)
              // Includes GAS seed, stream cursors and the gameplay random counter.
              assert.deepEqual(actual.arena, checkpoint.arena, context)
              frames.set(slot, value)
            }
          }
        }
        const advance = () =>
          check(
            slots.map((slot) => {
              const frame = frames.get(slot)
              return { kind: 'step', slot, token: frame.token, actions: choose(frame) }
            }),
          )
        await check(
          slots.map((slot) => ({
            kind: 'reset',
            slot,
            config: {
              seed: 71 + slot,
              episode: 1,
              layout: { count: slot % 4 },
              arena: slot === 2 ? { hp: { blue: 1 } } : {},
            },
          })),
        )
        assert.equal(new Set([...frames.values()].map((f) => f.token.world)).size, 64)
        await advance()
        assert.deepEqual(
          slots.filter((i) => frames.get(i).reason !== 'decision'),
          [2],
        )
        await check([
          {
            kind: 'reset',
            slot: 2,
            config: { seed: 73, episode: 2, arena: { positions: { red: { x: 4, y: 0 } } } },
          },
        ])
        await advance()
        assert.equal(frames.get(2).input.actions.blue.skill, 0)
        assert.equal(frames.get(2).token.decision, 1)
        assert.ok(slots.every((i) => i === 2 || frames.get(i).token.decision === 2))
      }
      assert.equal(pool.inspect().threads.length, workers)
      assert.equal(pool.inspect().reused, 384)
    } finally {
      for (const sim of oracle.values()) sim.dispose()
      await pool.close()
    }
  }
})

test('three shared-policy arenas publish a terminal once and request only active seats', async () => {
  const pool = simulationPool({ capacity: 3, workers: 2 })
  const order = [0, 1, 2],
    calls = []
  const actions = [
    { blue: 3, red: 0 },
    { blue: 0, red: 1 },
    { blue: 0, red: 15 },
  ]
  const policy = {
    version: 'reversed',
    space: ARENA_SPACE,
    select(rows) {
      calls.push(rows.map((row) => [row.slot, row.seat]))
      return rows.toReversed().map(({ view, ...id }) => ({ ...id, action: actions[id.slot][id.seat] }))
    },
  }
  const turn = () => pool.rollout(order, { blue: policy, red: policy })
  try {
    for (const slot of order)
      await pool.reset(slot, { seed: 71, limit: 24, arena: slot === 1 ? { hp: { blue: 1 } } : {} })
    const first = await turn()
    assert.equal(first.inputs, 6)
    assert.deepEqual(first.failed, [])
    assert.deepEqual(
      first.completed.map((r) => r.actions),
      actions,
    )
    assert.deepEqual(
      first.completed.map((r) => [r.slot, r.value.tick]),
      [
        [0, 12],
        [1, 2],
        [2, 12],
      ],
    )
    assert.deepEqual(
      first.decisions.map((r) => r.slot),
      [0, 2],
    )
    assert.deepEqual(first.terminal, [first.completed[1]])
    const b = first.terminal[0].value
    assert.equal(b.reason, 'red')
    assert.equal(b.views.blue.observation[0], 0)
    assert.deepEqual(
      b.events.map((e) => e.kind),
      ['cast', 'hit', 'end'],
    )
    assert.equal(b.rewards.blue, -1 - 0.01 - (0.01 * 2) / 120)
    const second = await turn()
    assert.deepEqual(
      second.terminal.map((r) => r.slot),
      [0, 2],
    )
    assert.deepEqual(second.completed, second.terminal)
    assert.deepEqual(second.decisions, [])
    assert.deepEqual(await pool.observe(1), b)
    const done = await turn()
    assert.deepEqual(done, { inputs: 0, completed: [], decisions: [], terminal: [], failed: [] })
    assert.deepEqual(
      calls.map((call) => call.length),
      [6, 4],
    )
    await pool.reset(1, { seed: 71, limit: 12 })
    const single = await turn()
    assert.deepEqual(calls[2], [
      [1, 'blue'],
      [1, 'red'],
    ])
    assert.deepEqual([single.inputs, single.completed.length, single.terminal.length], [2, 1, 1])
    assert.equal(pool.inspect().reused, 6)
  } finally {
    await pool.close()
  }
})

// Terminate deterministically before the supervisor publishes a worker's
// reply. No sleeps or scheduler-dependent races are needed to hit this edge.
test('retired replies cannot complete a new request or resurrect an unacknowledged hit', async (t) => {
  const pool = simulationPool({ capacity: 3, workers: 2, maxPending: 1, checkpointEvery: 2 })
  const cancellation = new AbortController()
  let intercept,
    stopped,
    late,
    injected = 0
  tap(t, (worker, { jobs, request }) => {
    if (jobs[0].command.slot !== 0) return
    if (intercept === 'inject') {
      intercept = undefined
      assert.notEqual(request, late.request)
      worker.emit('message', late)
      injected++
    } else if (intercept) {
      const kill = intercept === 'before'
      intercept = undefined
      worker.prependOnceListener('message', (reply) => {
        late = reply
        if (kill) {
          cancellation.abort()
          stopped = pool.terminate(0)
        }
      })
    }
  })
  try {
    let a = await pool.reset(0, { seed: 71 })
    const b = await pool.reset(1, { seed: 72 })
    const c = await pool.reset(2, { seed: 73 })
    for (let n = 1; n <= 3; n++) {
      if (n === 3) intercept = 'after'
      a = await pool.step(0, a.token, idle)
    }
    assert.deepEqual(late.rows[0].row.value, a)
    await pool.terminate(0)
    // Recovery restores decision 2 and replays only the committed third decision.
    const restored = await pool.observe(0)
    assert.ok(restored.token.generation > a.token.generation)
    assert.deepEqual(restored, { ...a, token: { ...a.token, generation: restored.token.generation } })
    intercept = 'inject'
    const next = await pool.step(0, restored.token, idle)
    assert.equal(next.token.decision, 4)
    assert.equal(next.tick, 48)
    intercept = 'before'
    const [lost, queued] = await pool.batch(
      [
        { slot: 0, kind: 'step', token: next.token, actions: { blue: 1, red: 0 } },
        { slot: 1, kind: 'step', token: b.token, actions: idle },
      ],
      cancellation.signal,
    )
    await stopped
    assert.equal(late.rows[0].row.value.state.red.hp, 88)
    assert.deepEqual(lost, { slot: 0, ok: false, error: 'simulation.uncertain', last: next.token })
    assert.deepEqual(queued, { slot: 1, ok: false, error: 'simulation.cancelled', last: b.token })
    await assert.rejects(pool.observe(0), /isolated/)
    assert.deepEqual(await pool.observe(1), b)
    const sibling = await pool.observe(2)
    assert.ok(sibling.token.generation > c.token.generation)
    assert.deepEqual(sibling, { ...c, token: { ...c.token, generation: sibling.token.generation } })
    intercept = 'inject'
    const fresh = await pool.reset(0, { seed: 71, episode: 2 })
    assert.equal(fresh.token.decision, 0)
    assert.equal(fresh.state.red.hp, 100)
    assert.equal(fresh.rewards.blue, 0)
    assert.deepEqual(fresh.events, [])
    await assert.rejects(pool.step(0, next.token, idle), /stale/)
    assert.deepEqual(await pool.observe(0), fresh)
    const { recovered, discarded, cancelled, reused } = pool.inspect()
    assert.deepEqual(
      { injected, recovered, discarded, cancelled, reused },
      { injected: 2, recovered: 2, discarded: 1, cancelled: 1, reused: 4 },
    )
  } finally {
    await pool.close()
  }
})
