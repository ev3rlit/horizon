import assert from 'node:assert/strict'
import test from 'node:test'
import { parse, stringify } from 'yaml'
import { lastSimulationTick } from '../packages/engine/src/chrono/ticks'
import {
  at,
  component,
  emit,
  entity,
  game,
  increment,
  seconds,
  when,
} from '../packages/engine/src/composition'
import {
  compileWorlds,
  compileWorldsResult,
  deriveWorld,
  type WorldProject,
} from '../packages/engine/src/worlds'

const arena = game(
  entity('Knight', component('hp', 100), when(at(seconds(1)), increment('hp', -1), emit('hit'))),
)
const project: WorldProject = {
  version: 1,
  definitions: [
    { id: 'play', game: arena, clock: { hz: 60 }, execution: { priority: 5 } },
    { id: 'preview', game: arena, clock: { hz: 30 } },
    { id: 'editor', game: arena, clock: { source: 'manual' } },
    { id: 'slow', game: arena, clock: { source: 'realtime', scale: 0.5 } },
    { id: 'logic', game: arena, clock: { mode: 'variable', scale: 0.1 } },
  ],
}
test('Scheduler Test: independent virtual, manual, real and scaled variable clocks do not drift', () => {
  function run(intervals: number[]) {
    const live = compileWorlds(project).create()
    const handles = project.definitions.map(({ id }) => live.instantiate(id, id))
    handles.forEach((h) => live.start(h))
    for (const dt of intervals) assert.deepEqual(live.advance(dt), [])
    const [play, preview, editor, slow, logic] = handles
    assert.deepEqual(
      handles.slice(0, 4).map((w) => live.inspect(w).steps),
      [600, 300, 0, 0],
    )
    assert.equal(live.inspect(logic).time, 1)
    assert.equal(live.inspect(logic).steps, intervals.length)
    live.step(editor, 60)
    live.advance(2, 'realtime')
    assert.deepEqual(
      [play, preview, editor, slow, logic].map((w) => live.inspect(w).time),
      [10, 10, 1, 1, 1],
    )
    const result = live.snapshot(play)
    live.close()
    return result
  }
  assert.deepEqual(run([10]), run(Array.from({ length: 1000 }, () => [0.003333, 0.006667]).flat()))
})

test('first allocation respects priority, deferred work gets a turn, visibility and debt are explicit', () => {
  const plan = compileWorlds({
    ...project,
    definitions: [
      ...project.definitions,
      { id: 'hide', game: arena, clock: { hz: 60 }, execution: { visibility: 'visible' } },
      { id: 'fast', game: arena, execution: { maxSteps: 2, catchUp: 'discard' } },
      { id: 'idle', game: arena, execution: { backgroundSteps: 2 } },
    ],
  })
  const live = plan.create()
  const [preview, play, hide, fast, idle] = ['preview', 'play', 'hide', 'fast', 'idle'].map((key) =>
    live.instantiate(key, key),
  )
  for (const h of live.list()) live.start(h)
  live.setVisible(hide, false)
  live.setVisible(idle, false)
  live.advance(1, 'virtual', { maxSteps: 1 })
  assert.equal(live.inspect(play).steps, 1)
  assert.equal(live.inspect(preview).steps, 0)
  assert.equal(live.inspect(hide).elapsed, 0)
  assert.equal(live.inspect(fast).discarded, 1e6)
  for (let i = 0; i < 2; i++) live.advance(0, 'virtual', { maxSteps: 1 })
  assert.ok(live.inspect(preview).steps > 0)
  live.advance(0)
  assert.equal(live.inspect(play).steps, 60)
  assert.equal(live.inspect(preview).steps, 30)
  assert.ok(live.inspect(idle).steps < 5)
  live.setVisible(hide, true)
  live.advance(1)
  assert.equal(live.inspect(hide).steps, 60)
  assert.equal(live.inspect(fast).steps, 2)
  assert.equal(live.inspect(fast).discarded, 1e6 + 966667)
  assert.ok(live.inspect(idle).lag > 0)
  live.close()
})

test('a time budget yields between steps without cancelling the next due event', () => {
  let time = 0
  const live = compileWorlds(project).create({ now: () => time++ })
  const a = live.instantiate('play', 'A')
  live.start(a)
  live.advance(2, 'virtual', { budgetMs: 10 })
  assert.ok(live.inspect(a).steps > 0 && live.inspect(a).steps < 120)
  live.advance(0)
  assert.equal(live.inspect(a).steps, 120)
  assert.throws(() => live.advance(-1), /world.time/)
  assert.throws(() => live.advance(0, 'virtual', { maxSteps: -1 }))
  live.close()
})

test('policy derivation retains source and game dependencies through TS, JSON and YAML', () => {
  const derived = deriveWorld(project.definitions[0], 'slowPlay', { clock: { hz: 20 } })
  const source = { ...project, definitions: [project.definitions[0], derived] }
  function check(input: unknown) {
    const plan = compileWorlds(input)
    const { spec, plan: game } = plan.definition('slowPlay')
    assert.equal(spec.origin?.base, 'play')
    assert.equal(spec.execution.priority, 5)
    assert.deepEqual(
      game.graph.rules.map((r) => r.emits),
      [['hit']],
    )
    const live = plan.create()
    for (const name of ['play', 'slowPlay']) live.start(live.instantiate(name, name))
    live.advance(1)
    const result = live.list().map((h) => live.snapshot(h))
    assert.deepEqual(
      result.map((s) => s.clock.steps),
      [60, 20],
    )
    assert.deepEqual(result[0].simulation, result[1].simulation)
    live.close()
    return result
  }
  const result = check(source)
  assert.deepEqual(check(JSON.parse(JSON.stringify(source))), result)
  assert.deepEqual(check(parse(stringify(source))), result)
  const broken = {
    ...source,
    definitions: [source.definitions[0], { ...derived, scenes: [{ id: 'one', scene: 'unknown' }] }],
  }
  for (const input of [broken, JSON.parse(JSON.stringify(broken)), parse(stringify(broken))]) {
    const rejection = compileWorldsResult(input)
    if (rejection.ok) assert.fail()
    assert.deepEqual(rejection.error.path, ['definitions', 1, 'scenes', 0, 'scene'])
  }
})

test('sub-microsecond frame remainders survive repeated fractional host deltas', () => {
  const live = compileWorlds(project).create()
  const a = live.instantiate('play', 'A')
  live.start(a)
  for (let frame = 0; frame < 1000; frame++) live.advance(1 / 120)
  assert.equal(live.inspect(a).elapsed, 8333333)
  assert.equal(live.inspect(a).steps, 500)
  live.close()
})

test('manual steps on a variable clock use rational intervals even after an irregular frame and restore', () => {
  const live = compileWorlds({
    version: 1,
    definitions: [{ id: 'field', game: arena, clock: { mode: 'variable', hz: 60 } }],
  }).create()
  try {
    const a = live.instantiate('field', 'A')
    live.start(a)
    live.advance(0.123456)
    live.pause(a)
    live.step(a, 17)
    const b = live.restore(live.snapshot(a), 'B')
    live.step(a, 43)
    for (let i = 0; i < 43; i++) live.step(b)
    assert.equal(live.snapshot(a).simulation.tick, 1_123_456)
    assert.deepEqual(live.snapshot(a), live.snapshot(b))
  } finally {
    live.close()
  }
})

test('no manual step may commit inputs or outputs if its remaining clock range is too small', () => {
  const live = compileWorlds(project).create()
  try {
    const a = live.instantiate('play', 'A')
    live.start(a)
    // Fund time but do not consume it yet. Check the entire manual batch
    // before the first tick and keep the existing owner's save restorable.
    live.advance((lastSimulationTick - 100_000) / 1e6, 'virtual', { maxSteps: 0 })
    live.pause(a)
    const events: string[] = []
    live.subscribe(a, (msg) => events.push(msg.output.name))
    const before = live.snapshot(a)
    assert.throws(() => live.step(a, 60), /world.time/)
    assert.deepEqual(events, [])
    assert.deepEqual(live.snapshot(a), before)
    assert.deepEqual(live.snapshot(live.restore(before, 'B')), before)
  } finally {
    live.close()
  }
})

test('non-numeric wall intervals cannot be coerced into funded time', () => {
  const live = compileWorlds(project).create()
  try {
    const a = live.instantiate('play', 'A')
    live.start(a)
    for (const value of [true, '1', null, NaN, Infinity])
      assert.throws(() => live.advance(value as number), /world.time/)
    assert.equal(live.inspect(a).elapsed, 0)
  } finally {
    live.close()
  }
})

test('large discarded intervals saturate the metric without corrupting future saves', () => {
  const live = compileWorlds({
    version: 1,
    definitions: [{ id: 'field', game: arena, execution: { catchUp: 'discard' } }],
  }).create()
  try {
    const a = live.instantiate('field', 'A')
    live.start(a)
    for (let i = 0; i < 2; i++) assert.deepEqual(live.advance(5e9, 'virtual', { maxSteps: 0 }), [])
    assert.equal(live.inspect(a).discarded, Number.MAX_SAFE_INTEGER)
    const b = live.restore(live.snapshot(a), 'B')
    live.advance(1)
    assert.deepEqual(live.snapshot(a), live.snapshot(b))
    assert.equal(live.inspect(a).steps, 60)
  } finally {
    live.close()
  }
})

test('discarding missed time never discards a turn owed by the shared scheduler', () => {
  const live = compileWorlds({
    version: 1,
    definitions: [{ id: 'stage', game: arena, clock: { hz: 10 }, execution: { catchUp: 'discard' } }],
  }).create()
  try {
    const worlds = ['C', 'B', 'A'].map((id) => live.instantiate('stage', id))
    for (const h of worlds) live.start(h)
    for (let i = 0; i < 30; i++) {
      assert.deepEqual(live.advance(0.1, 'virtual', { maxSteps: 1 }), [])
      assert.equal(live.inspect(worlds[2 - (i % 3)]).steps, 1 + Math.floor(i / 3))
    }
    for (const h of worlds) {
      assert.equal(live.inspect(h).steps, 10)
      assert.equal(live.profile(h).discardedUs, 2e6)
      assert.equal(live.profile(h).lagUs, 0)
    }
  } finally {
    live.close()
  }
})

test('a scaled clock exceeding its range identifies the affected owner and leaves its peers schedulable', () => {
  const live = compileWorlds({
    version: 1,
    definitions: [
      { id: 'fast', game: arena, clock: { scale: 1000 } },
      { id: 'normal', game: arena, execution: { maxSteps: 1 } },
    ],
  }).create()
  try {
    const fast = live.instantiate('fast', 'A')
    const normal = live.instantiate('normal', 'B')
    live.start(fast)
    live.start(normal)
    const before = live.snapshot(fast)
    const [failure] = live.advance(10_000_000)
    assert.equal(failure.code, 'world.time')
    assert.deepEqual(failure.path, ['definitions', 0, 'clock'])
    assert.equal(failure.context.id, fast.id)
    assert.equal(failure.context.generation, fast.generation)
    assert.equal(failure.context.committed, false)
    assert.equal(live.profile(fast).errors, 1)
    assert.deepEqual(live.snapshot(fast), before)
    assert.equal(live.inspect(normal).steps, 1)
    assert.deepEqual(live.advance(0.001), [])
    assert.equal(live.inspect(fast).steps, 60)
  } finally {
    live.close()
  }
})
