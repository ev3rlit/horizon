import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ARENA_SPACE,
  Simulation,
  rule,
  type Config,
  type Frame,
  type Joint,
  type Token,
} from '../../packages/engine/src/simulation/driver.js'
import {
  simulationPool,
  type PoolCommand,
  type PoolPolicy,
  type PoolRow,
} from '../../packages/engine/src/simulation/pool.js'

const idle: Joint = { blue: 0, red: 0 }
const slots = Array.from({ length: 64 }, (_, slot) => slot)
const start = (slot: number): Config => ({
  seed: 71 + slot,
  episode: 1,
  arena: slot === 2 ? { hp: { blue: 1 } } : {},
})
function unwrap(row: PoolRow) {
  if (!row.ok) throw new Error(row.error)
  return row.value
}

function equalFrame(actual: Frame, expected: Frame, slot: number, actions?: Joint) {
  const { token, tick } = actual
  // Only lease identity varies with placement. Everything observed by a
  // policy, the RNG and event order must agree at every boundary.
  assert.deepEqual(
    actual,
    { ...expected, token: { ...expected.token, world: token.world, generation: token.generation } },
    JSON.stringify({ slot, token, tick, actions, seed: start(slot).seed }),
  )
}

function choose(frame: Frame) {
  return { blue: rule(frame.views.blue), red: rule(frame.views.red) }
}

function reference(slot: number) {
  const sim = new Simulation('Reference')
  try {
    const initial = sim.reset(start(slot))
    const first = sim.step(initial.token, choose(initial))
    const current = slot === 2 ? sim.reset({ seed: 171, episode: 2 }) : first
    const next = sim.step(current.token, choose(current))
    return { initial, first, current, next }
  } finally {
    sim.dispose()
  }
}

test('64 resident simulations match independent drivers with selective reset, for serial and 2/4 real workers and 1/16/64 rows', async () => {
  const expected = slots.map(reference)
  assert.equal(expected[2].first.reason, 'red')
  assert.equal(expected.filter((x) => x.first.reason === 'decision').length, 63)
  for (const workers of [0, 2, 4]) {
    const pool = simulationPool({ capacity: 64, workers })
    try {
      for (const size of [1, 16, 64]) {
        async function run(make: (slot: number) => PoolCommand) {
          const frames: Frame[] = []
          for (let i = 0; i < 64; i += size) {
            const order = slots.slice(i, i + size).reverse()
            const rows = await pool.batch(order.map(make))
            assert.deepEqual(
              rows.map((r) => r.slot),
              order,
            )
            for (const row of rows) frames[row.slot] = unwrap(row)
          }
          return frames
        }
        const initial = await run((slot) => ({ kind: 'reset', slot, config: start(slot) }))
        const first = await run((slot) => ({
          kind: 'step',
          slot,
          token: initial[slot].token,
          actions: choose(initial[slot]),
        }))
        const replaced = await pool.reset(2, { seed: 171, episode: 2 })
        const current = await run((slot) => ({ kind: 'observe', slot }))
        const next = await run((slot) => ({
          kind: 'step',
          slot,
          token: current[slot].token,
          actions: choose(current[slot]),
        }))
        for (const slot of slots) {
          equalFrame(initial[slot], expected[slot].initial, slot)
          equalFrame(first[slot], expected[slot].first, slot, choose(initial[slot]))
          assert.deepEqual(current[slot], slot === 2 ? replaced : first[slot])
          equalFrame(current[slot], expected[slot].current, slot)
          equalFrame(next[slot], expected[slot].next, slot, choose(current[slot]))
        }
        assert.ok(replaced.token.generation > first[2].token.generation)
        assert.equal(first[2].views.blue.observation[0], 0)
        assert.equal(replaced.views.blue.observation[0], 1)
      }
      const report = pool.inspect()
      assert.equal(report.reused, 64 * 2 * 3)
      assert.equal(report.worlds, 64)
      assert.equal(report.threads.length, workers || 1)
      assert.ok(report.threads.every((id) => (workers ? id > 0 : id === 0)))
    } finally {
      await pool.close()
    }
  }
})

test('compatible seats infer in reverse reply order and each world advances just once', async () => {
  const pool = simulationPool({ capacity: 3, workers: 2 })
  const calls: number[] = []
  const policy: PoolPolicy = {
    space: ARENA_SPACE,
    version: 'ai-1',
    select(rows) {
      calls.push(rows.length)
      return rows
        .map(({ view, ...tags }) => {
          assert.deepEqual(Object.keys(view).sort(), ['mask', 'observation'])
          return { ...tags, action: rule(view) }
        })
        .reverse()
    },
  }
  try {
    const order = [0, 1, 2],
      controllers = { blue: policy, red: policy }
    const initial = (
      await pool.batch(
        order.map((slot) => ({ kind: 'reset', slot, config: slot === 1 ? start(2) : start(0) })),
      )
    ).map(unwrap)
    const result = await pool.rollout(order, controllers)
    assert.equal(result.inputs, 6)
    assert.deepEqual(calls, [6])
    assert.deepEqual(
      result.completed.map((x) => x.slot),
      order,
    )
    assert.deepEqual(
      result.decisions.map((x) => x.slot),
      [0, 2],
    )
    assert.deepEqual(
      result.terminal.map((x) => x.slot),
      [1],
    )
    assert.equal(result.terminal[0].value.reason, 'red')
    assert.equal(result.terminal[0].value.views.blue.observation[0], 0)
    assert.deepEqual(result.failed, [])
    const changed = await pool.reset(1, { seed: 71, arena: { positions: { red: { x: 4, y: 0 } } } })
    assert.notEqual(choose(initial[1]).blue, choose(changed).blue)
    await assert.rejects(pool.step(1, initial[1].token, idle))
    assert.deepEqual(await pool.observe(1), changed)
    assert.deepEqual(await pool.observe(2), result.completed[2].value)
    const two = await pool.rollout([1], controllers)
    assert.equal(two.inputs, 2)
    assert.equal(two.completed.length, 1)
    assert.equal(two.completed[0].actions.blue, choose(changed).blue)
    await pool.batch(order.map((slot) => ({ kind: 'reset', slot, config: { seed: 71, limit: 12 } })))
    const separated = await pool.rollout(order, { blue: policy, red: { ...policy, version: 'ai-2' } }, 2)
    assert.equal(separated.terminal.length, 3)
    assert.deepEqual(calls, [6, 2, 2, 1, 2, 1])
    const ended = await pool.rollout(order, controllers)
    assert.deepEqual([ended.inputs, ended.completed.length, ended.decisions.length], [0, 0, 0])
    assert.deepEqual(calls, [6, 2, 2, 1, 2, 1])
  } finally {
    await pool.close()
  }
})

test('a delayed policy response cannot overwrite a reset or expose an invalid partial joint action', async () => {
  const pool = simulationPool({ capacity: 2 })
  try {
    await pool.reset(0, start(0))
    await pool.reset(1, start(1))
    let replaced: Token | undefined
    const policy: PoolPolicy = {
      space: ARENA_SPACE,
      version: 'paused',
      async select(rows) {
        replaced = (await pool.reset(0, { seed: 99 })).token
        return rows.map(({ view, ...input }) => ({ ...input, action: rule(view) }))
      },
    }
    const result = await pool.rollout([0, 1], { blue: policy, red: policy })
    assert.deepEqual(
      result.failed.map((r) => r.slot),
      [0],
    )
    assert.deepEqual(
      result.completed.map((r) => r.slot),
      [1],
    )
    const untouched = await pool.observe(0)
    assert.deepEqual(untouched.token, replaced)
    assert.equal(untouched.tick, 0)
    const duplicate: PoolPolicy = {
      space: ARENA_SPACE,
      version: 'broken',
      select(rows) {
        const { view, ...first } = rows[0]
        return rows.map(() => ({ ...first, action: rule(view) }))
      },
    }
    const failed = await pool.rollout([0], { blue: duplicate, red: duplicate })
    assert.equal(failed.failed[0].error, 'simulation.policy')
    assert.deepEqual(await pool.observe(0), untouched)
    await assert.rejects(
      pool.rollout([0], { blue: duplicate, red: { ...duplicate, space: 'other' } }),
      /space/,
    )
    await assert.rejects(
      pool.batch([
        { kind: 'reset', slot: 0, config: start(0) },
        { kind: 'observe', slot: 0 },
      ]),
      /duplicate/,
    )
    assert.deepEqual(await pool.observe(0), untouched)
  } finally {
    await pool.close()
  }
})

test('a lost worker restores a verified checkpoint plus later actions, then refuses a late token', async () => {
  const pool = simulationPool({ capacity: 2, workers: 2, checkpointEvery: 2 })
  const control = new Simulation('Control')
  try {
    let frame = await pool.reset(0, start(0))
    const sibling = await pool.reset(1, start(1))
    let expected = control.reset(start(0))
    for (let turn = 0; turn < 3; turn++) {
      const actions = turn === 2 ? { blue: 3, red: 0 } : choose(expected)
      frame = await pool.step(0, frame.token, actions)
      expected = control.step(expected.token, actions)
    }
    await pool.terminate(0)
    assert.deepEqual(await pool.observe(1), sibling)
    const [late] = await pool.batch([{ kind: 'step', slot: 0, token: frame.token, actions: idle }])
    if (late.ok) assert.fail('retired generation accepted')
    assert.equal(late.error, 'simulation.stale')
    const recovered = await pool.observe(0)
    equalFrame(recovered, expected, 0)
    assert.deepEqual(late.last, recovered.token)
    assert.ok(recovered.token.generation > frame.token.generation)
    equalFrame(await pool.step(0, recovered.token, idle), control.step(expected.token, idle), 0)
    assert.equal(pool.inspect().recovered, 1)
    assert.equal(pool.inspect().discarded, 0)
  } finally {
    control.dispose()
    await pool.close()
  }
})

test('uncertain writes are isolated, cancelled queued work stays put, and a fresh key recovers capacity', async () => {
  const pool = simulationPool({ capacity: 3, workers: 2, maxPending: 1 })
  try {
    const [a, b, c] = (
      await pool.batch([0, 1, 2].map((slot) => ({ kind: 'reset', slot, config: start(slot) })))
    ).map(unwrap)
    const abort = new AbortController()
    const pending = pool.batch(
      [a, b].map(({ token }, slot) => ({ kind: 'step', slot, token, actions: idle })),
      abort.signal,
    )
    // Hand off exactly one row, then fence the worker before its reply can run.
    await Promise.resolve()
    assert.equal(pool.inspect().borrowed, 1)
    assert.equal(pool.inspect().queued, 1)
    abort.abort()
    const stopping = pool.terminate(0)
    const [lost, cancelled] = await pending
    await stopping
    assert.deepEqual(lost, { slot: 0, ok: false, error: 'simulation.uncertain', last: a.token })
    assert.deepEqual(cancelled, { slot: 1, ok: false, error: 'simulation.cancelled', last: b.token })
    assert.deepEqual(await pool.observe(1), b)
    equalFrame(await pool.observe(2), c, 2)
    await assert.rejects(pool.step(0, a.token, idle), /isolated/)
    await assert.rejects(pool.reset(0, start(0)), /isolated/)
    const fresh = await pool.reset(0, { seed: 72 })
    assert.ok(fresh.token.generation > a.token.generation)
    await assert.rejects(pool.step(0, a.token, idle), /stale/)
    const stats = pool.inspect()
    assert.deepEqual([stats.recovered, stats.discarded, stats.cancelled, stats.peak], [1, 1, 1, 1])
  } finally {
    await pool.close()
  }
})

test('an interrupted reset fences the requested episode even when its first observation never arrived', async () => {
  const pool = simulationPool({ capacity: 1, workers: 1 })
  try {
    const config = { seed: 71, episode: 5 }
    const pending = pool.batch([{ kind: 'reset', slot: 0, config }])
    await Promise.resolve()
    const stopping = pool.terminate(0)
    assert.deepEqual(await pending, [{ slot: 0, ok: false, error: 'simulation.uncertain' }])
    await stopping
    await assert.rejects(pool.reset(0, config), /isolated/)
    const fresh = await pool.reset(0, { seed: 71, episode: 6 })
    assert.equal(fresh.token.episode, 6)
  } finally {
    await pool.close()
  }
})

test('concurrent single writes coalesce, conflicts fence both sides, invalid rows preserve state', async () => {
  const pool = simulationPool({ capacity: 3, workers: 1 })
  try {
    const frames = await Promise.all([0, 1, 2].map((slot) => pool.reset(slot, start(slot))))
    assert.equal(pool.inspect().messages, 1)
    const commands: PoolCommand[] = frames.map(({ token }, slot) => ({
      slot,
      kind: 'step',
      token,
      actions: { ...idle },
    }))
    const first = pool.batch(
      commands.map((c, slot) => ({
        ...c,
        access: slot === 1 ? { writes: ['score'] } : { reads: ['score'] },
      })),
    )
    const second = pool.batch(commands)
    const rows = await first
    assert.ok(rows.every((r) => r.ok))
    assert.ok((await second).every((r) => !r.ok && r.error === 'simulation.busy'))
    assert.equal(pool.inspect().barriers, 1)
    assert.ok(pool.inspect().copyMs > 0)
    assert.ok(pool.inspect().queueMs > 0)
    assert.equal(pool.inspect().messages, 4)
    const after = rows.map(unwrap)
    const invalid = await pool.batch([
      { kind: 'step', slot: 0, token: after[0].token, actions: { blue: Number.NaN, red: 0 } },
      { kind: 'step', slot: 1, token: after[1].token, actions: idle },
      { kind: 'reset', slot: 2, config: { seed: -1 } },
    ])
    assert.deepEqual(
      invalid.map((r) => r.ok),
      [false, true, false],
    )
    assert.deepEqual(await pool.observe(0), after[0])
    assert.deepEqual(await pool.observe(2), after[2])
    await pool.release(0)
    const next = await pool.reset(0, start(0))
    assert.ok(next.token.generation > after[0].token.generation)
    await assert.rejects(pool.step(0, frames[0].token, idle), /stale/)
  } finally {
    await pool.close()
  }
})

test('1,000 leases return every world, queue entry, worker and buffer to baseline', async (t) => {
  const pool = simulationPool({ capacity: 50, workers: 2, maxPending: 16 })
  const live = () => {
    const { worlds, queued, borrowed } = pool.inspect()
    return { worlds, queued, borrowed }
  }
  const baseline = live()
  const before = pool.inspect().subscriptions
  const counters = () => {
    const { worlds, workers, queued, borrowed, subscriptions, peak, reused, discarded } = pool.inspect()
    return { worlds, workers, queued, borrowed, subscriptions, peak, reused, discarded }
  }
  const initial = counters()
  try {
    for (let cycle = 0; cycle < 20; cycle++) {
      const selected = slots.slice(0, 50)
      const opened = await pool.batch(
        selected.map((slot) => ({ kind: 'reset', slot, config: { seed: cycle * 50 + slot } })),
      )
      assert.equal(opened.length, 50)
      assert.ok(opened.every((row) => unwrap(row).token.generation === cycle + 1))
      const advanced = await pool.batch(
        opened.map((row) => ({
          kind: 'step',
          slot: row.slot,
          token: unwrap(row).token,
          actions: idle,
        })),
      )
      assert.ok(advanced.every((row) => unwrap(row).tick === 12))
      assert.equal(pool.inspect().reused, (cycle + 1) * 50)
      await Promise.all(selected.map((slot) => pool.release(slot)))
      assert.deepEqual(live(), baseline)
      assert.equal(pool.inspect().subscriptions, 2)
    }
    assert.equal(pool.inspect().peak, 16)
    assert.equal(pool.inspect().threads.length, 2)
    assert.equal(pool.inspect().discarded, 0)
    const released = counters()
    const last = pool.reset(1, start(1))
    const closing = pool.close()
    await assert.rejects(pool.observe(1), /closed/)
    assert.equal((await last).tick, 0)
    await closing
    assert.deepEqual(live(), baseline)
    assert.equal(pool.inspect().workers, 0)
    assert.equal(pool.inspect().subscriptions, before)
    assert.equal(pool.inspect().reused, 1000)
    if (process.env.SIMULATION_EVIDENCE)
      t.diagnostic(JSON.stringify({ case: 'leases', initial, released, closed: counters() }))
  } finally {
    await pool.close()
  }
})
