import assert from 'node:assert/strict'
import test from 'node:test'
import {
  component,
  emit,
  entity,
  event,
  every,
  game,
  increment,
  seconds,
  when,
} from '../packages/engine/src/composition'
import { compileWorlds, evaluateWorlds } from '../packages/engine/src/worlds'
import { nodeWorldPool } from '../packages/engine/src/worlds/node'

const plan = compileWorlds({
  version: 1,
  definitions: [
    {
      id: 'battle',
      game: game(
        entity(
          'Knight',
          component('hp', 100),
          when(event('attack'), increment('hp', -4), emit('save', 1)),
          when(event('defend'), increment('hp', 1), emit('save', 0)),
          when(every(seconds(1)), increment('hp', -1), emit('hit')),
        ),
      ),
    },
  ],
})
const original = plan.create()
const h = original.instantiate('battle', 'main', 17)
original.start(h)
original.advance(0.125)
const saved = original.snapshot(h)
original.close()
const actions = ['attack', 'defend', 'attack', 'defend'].map((event, index) => ({
  id: 'move' + index,
  replay: { steps: 1200 + index, inputs: [{ step: index, event }] },
}))

test('worker pool: two real threads reuse linked plans, results match serial in declaration order', async () => {
  const pool = nodeWorldPool(2)
  try {
    const serial = await evaluateWorlds(plan, saved, actions)
    const parallel = await evaluateWorlds(plan, saved, actions, { pool })
    assert.deepEqual(parallel.results, serial.results)
    assert.deepEqual(
      parallel.runs.map((r) => r.id),
      actions.map((r) => r.id),
    )
    assert.equal(new Set(parallel.runs.map((r) => r.thread)).size, 2)
    assert.ok(parallel.runs.every((r) => r.thread > 0 && r.elapsedMs >= r.computeMs))
    assert.equal(parallel.runs.filter((r) => r.reused).length, 2)
    assert.deepEqual(
      pool.inspect().map((l) => l.completed),
      [2, 2],
    )
    assert.ok(parallel.elapsedMs > 0)
    assert.ok(serial.runs.every((r) => r.thread === 0))
    const again = await evaluateWorlds(plan, saved, actions, { pool })
    assert.deepEqual(again.results, serial.results)
    assert.ok(again.runs.every((r) => r.reused))
  } finally {
    await pool.close()
  }
  assert.deepEqual(pool.inspect(), [])
  await assert.rejects(evaluateWorlds(plan, saved, actions, { pool }), /world.workerClosed/)
})

test('worker pool: conflicting reads, writes and external effects are serialized; read-only groups share workers', async () => {
  const pool = nodeWorldPool(3)
  try {
    const batch = [
      { writes: ['loot'] },
      { reads: ['loot'] },
      { effects: ['publish'] },
      { reads: ['score'] },
      { reads: ['score'] },
    ].map((access, i) => ({ ...actions[i % 4], id: 'task' + i, access }))
    const report = await evaluateWorlds(plan, saved, batch, { pool })
    assert.deepEqual(
      report.runs.map((run) => run.thread === 0),
      [true, true, true, false, false],
    )
    assert.notEqual(report.runs[3].thread, report.runs[4].thread)
    assert.deepEqual(report.results, (await evaluateWorlds(plan, saved, batch)).results)
    await assert.rejects(
      evaluateWorlds(plan, saved, [actions[0], actions[0]], { pool }),
      /world.duplicate/,
    )
  } finally {
    await pool.close()
  }
})
test('worker pool: abort retires busy lanes; an invalid replay does not poison the next batch', async () => {
  const pool = nodeWorldPool(2)
  try {
    const cancel = new AbortController()
    const pending = evaluateWorlds(
      plan,
      saved,
      actions.map((a) => ({ ...a, replay: { steps: 1000000, inputs: [] } })),
      { pool, signal: cancel.signal },
    )
    cancel.abort()
    await assert.rejects(pending, /world.cancelled/)
    assert.ok(pool.inspect().every((row) => !row.busy))
    await assert.rejects(
      evaluateWorlds(
        plan,
        saved,
        [actions[0], { id: 'bad', replay: { steps: 1, inputs: [{ event: 'invalid', step: 0 }] } }],
        { pool },
      ),
    )
    const next = await evaluateWorlds(plan, saved, actions, { pool })
    assert.equal(next.results.length, 4)
    assert.ok(pool.inspect().every((row) => !row.busy))
  } finally {
    await pool.close()
  }
})

test('worker messages reuse equal snapshots and return only mutable game and scene state', async () => {
  const { worldPool } = await import('../packages/engine/src/worlds/pool')
  const { evaluator } = await import('../packages/engine/src/worlds/worker')
  const arena = plan.ir.definitions[0].game
  const simulation = compileWorlds({
    version: 1,
    definitions: [
      {
        id: 'duel',
        game: arena,
        scenes: [
          { id: 'left', scene: 'tower' },
          { id: 'right', scene: 'tower' },
        ],
      },
    ],
    scenes: [{ id: 'tower', game: arena }],
  })
  const host = simulation.create()
  const root = host.instantiate('duel', 'game')
  host.start(root)
  const a = host.snapshot(root)
  host.advance(1)
  const b = host.snapshot(root)
  host.close()
  const messages: { plan: boolean; checkpoint: boolean }[] = []
  const replies: unknown[] = []
  const pool = worldPool(1, (_, receive) => {
    const run = evaluator(1)
    return {
      send(message) {
        messages.push({ plan: !!message.ir, checkpoint: !!message.saved })
        const reply = structuredClone(run(structuredClone(message)))
        replies.push(structuredClone(reply))
        receive(reply)
      },
      async terminate() {},
    }
  })
  try {
    for (const saved of [a, structuredClone(a), b]) {
      const jobs = actions.slice(0, 2)
      const actual = await evaluateWorlds(simulation, saved, jobs, { pool })
      const serial = await evaluateWorlds(simulation, saved, jobs)
      assert.deepEqual(actual.results, serial.results)
      assert.ok(JSON.stringify(actual.results) === JSON.stringify(serial.results), 'same wire order')
      assert.ok(Object.isFrozen(actual.results[0].snapshot.scenes[0].simulation.game))
    }
    assert.deepEqual(
      messages.map((m) => m.plan),
      [true, false, false, false, false, false],
    )
    assert.deepEqual(
      messages.map((m) => m.checkpoint),
      [true, false, false, false, true, false],
    )
    for (const reply of replies) {
      assert.doesNotMatch(JSON.stringify(reply), /"game":/)
    }
  } finally {
    await pool.close()
  }
})
