import test from 'node:test'
import assert from 'node:assert/strict'
import { world, event, sequence, clock } from 'everlight-engine'
import { createLiveGame } from '../../packages/engine/src/live/game.js'
import { createLiveWorlds } from '../../packages/engine/src/live/worlds.js'

const target = world.ref('game', 1)
const pause = { op: 'replace', path: '/instances/game/state', value: 'paused' }
const rate = { op: 'replace', path: '/instances/game/clock/hz', value: 30 }
const edit = { baseRevision: 0, pins: { game: 1 }, patch: [pause, rate] }

test('LR04 · restoring the desired state through the manager leaves elapsed play intact', () => {
  const one = createLiveWorlds(),
    two = createLiveWorlds()
  try {
    one.execute({
      operation: sequence(world.pause(target), event.post(target, 'damage', 10), world.step(target, 10)),
    })
    assert.equal(one.observe().worlds[0].status, 'paused')
    assert.equal(one.observe().instances.game.state, 'running')
    one.apply({ baseRevision: 0, configure: world.configure(target, world.running()) })
    const {
      worlds: [row],
      revision,
    } = one.observe()
    assert.deepEqual([revision, row.values['Hero.hp'], row.steps, row.status], [0, 90, 10, 'running'])
    assert.equal(two.observe().worlds[0].values['Hero.hp'], 100)
    assert.deepEqual(one.query({ query: world.inspect(target) }), row)
    assert.throws(() => one.query({ query: world.inspect(world.ref('game')) }))
    assert.throws(() =>
      one.apply({ baseRevision: 0, configure: world.configure(world.ref('game'), clock.fixed(10)) }),
    )
  } finally {
    one.close()
    two.close()
  }
})

test('LR05 · generation pins cover an entire change and every nested operation', () => {
  const live = createLiveWorlds()
  try {
    live.execute({ operation: event.post(target, 'damage', 10) })
    const before = live.observe()
    for (const candidate of [
      { ...edit, pins: undefined },
      { ...edit, pins: { game: 2 } },
      { ...edit, patch: [pause, { ...rate, value: 0 }] },
      { ...edit, patch: [pause, { ...rate, path: '/instances/game/seed' }] },
      { ...edit, patch: [pause, { ...pause, op: 'test', value: 'running' }] },
      { ...edit, patch: [pause, { ...pause, path: '/instances/other/state' }] },
    ]) {
      assert.throws(() => live.apply(candidate))
      assert.deepEqual(live.observe(), before)
    }
    for (const forbidden of [
      world.step(world.ref('game')),
      world.step(world.ref('game', 2)),
      world.dispose(target),
      event.post(target, 'hidden', 10),
    ]) {
      assert.throws(() => live.execute({ operation: sequence(world.pause(target), forbidden) }))
      assert.deepEqual(live.observe(), before)
    }
    live.apply(edit)
    const after = live.observe()
    assert.deepEqual(
      [after.revision, after.instances.game.clock.hz, after.worlds[0].status],
      [1, 30, 'paused'],
    )
    assert.throws(() => live.apply(edit))
    assert.deepEqual(live.observe(), after)
    live.execute({ operation: world.step(target) })
    assert.equal(live.observe().worlds[0].values['Hero.hp'], 90)
  } finally {
    live.close()
  }
})

test('The opt-in WorldCommand adapter and live controls share one manager and generation', () => {
  const owner = createLiveWorlds()
  try {
    const changes: number[] = []
    const legacy = owner.legacyManager(() => changes.push(owner.observe().stateVersion))
    const { handle } = legacy.frame().worlds[0]
    assert.ok(legacy.dispatch({ op: 'pause', target: handle }, 'cli').ok)
    assert.equal(owner.observe().worlds[0].status, 'paused')
    owner.execute({ operation: event.post(target, 'damage', 10) })
    assert.ok(legacy.dispatch({ op: 'step', target: handle, count: 10 }, 'editor').ok)
    owner.apply({ baseRevision: 0, configure: world.configure(target, world.running()) })
    const row = legacy.frame().worlds[0]
    assert.deepEqual([row.status, row.steps, row.values['Hero.hp']], ['running', 10, 90])
    assert.deepEqual(changes, [1, 3])
    assert.ok(legacy.dispatch({ op: 'runtime', request: { verb: 'observe' } }, 'cli').ok)
    assert.deepEqual(changes, [1, 3])
    assert.ok(legacy.dispatch({ op: 'reset', target: handle }, 'cli').ok)
    assert.throws(() => owner.apply(edit))
    assert.throws(() => owner.execute({ operation: world.pause(target) }))
  } finally {
    owner.close()
  }
})

test('LR06 · training writes use an expected value and never impersonate damage', () => {
  const effects: unknown[] = []
  const owner = createLiveGame('training', { onEmit: (e) => effects.push(e) })
  const training = { kind: 'state', id: 'trainingHealth', value: 75, expected: 100 }
  const damage = { kind: 'event', id: 'damage', value: 10 }
  try {
    const source = owner.source()
    owner.execute({ operation: training })
    assert.equal(owner.observe().hp, 75)
    assert.equal(effects.length, 0)
    for (const operation of [
      training,
      { ...training, value: 101, expected: 75 },
      { ...training, value: 1.5, expected: 75 },
      { ...damage, value: 0 },
      { ...damage, value: -1 },
      { ...damage, id: 'trainingHealth' },
      { ...damage, extra: 1 },
    ]) {
      assert.throws(() => owner.execute({ operation }))
      assert.equal(owner.observe().stateVersion, 1)
    }
    owner.execute({ operation: { kind: 'advance', tick: 120 } })
    const result = owner.execute({ operation: damage, changeId: { writer: 'coach', sequence: 3 } })
    assert.equal(result.tick, 120)
    assert.equal(owner.observe().hp, 65)
    assert.equal(owner.observe().hits, 1)
    assert.equal(effects.length, 1)
    assert.equal(owner.observe().revision, 0)
    assert.strictEqual(owner.source(), source)
    const fresh = createLiveGame('training', { source })
    assert.equal(fresh.observe().hp, 100)
    fresh.close()
  } finally {
    owner.close()
  }
})
