import test from 'node:test'
import assert from 'node:assert/strict'
import {
  Arena,
  type ArenaConfig,
  type ArenaSnapshot,
  type JointAction,
  type Intent,
  type ArenaEvent,
} from '../../packages/engine/src/simulation/arena.js'

const wait: Intent = { move: [0, 0], skill: 0 }
const strike: Intent = { move: [0, 0], skill: 1 }
const idle: JointAction = { blue: wait, red: wait }
const roundTrip = <T>(value: T): T => JSON.parse(JSON.stringify(value))

function step(arena: Arena, actions: JointAction = idle, ticks = 12) {
  const events: ArenaEvent[] = []
  for (let i = 0; i < ticks; i++) {
    events.push(...arena.tick(actions, i === 0))
    if (events.some((e) => e.kind === 'end')) break
  }
  return events
}

test('inputs are one-shot GAS grants; visibility, masks and inspection consume no commands or RNG', () => {
  const arena = new Arena()
  const initial = arena.snapshot()
  for (let i = 0; i < 3; i++) {
    assert.equal(arena.visible('blue'), true)
    assert.deepEqual(arena.allowed('blue'), [true, true, true])
    arena.view()
  }
  assert.deepEqual(arena.snapshot(), initial)
  const events = step(arena, { blue: { move: [0, 1], skill: 1 }, red: wait })
  assert.deepEqual(
    events.map((e) => [e.tick, e.kind, e.amount]),
    [
      [2, 'cast', 0],
      [2, 'hit', 12],
    ],
  )
  const { blue, red } = arena.view()
  assert.ok(Math.abs(blue.y - 0.3) < 1e-12)
  assert.equal(red.hp, 88)
  assert.ok(Math.abs(blue.cooldown - 0.416667) < 1e-12)
  assert.deepEqual(arena.allowed('blue'), [true, false, true])
  step(arena, idle, 48)
  assert.equal(arena.allowed('blue')[1], false)
  step(arena, idle, 2)
  assert.equal(arena.allowed('blue')[1], true)
  arena.dispose()
})

test('a target moving out of melee reach before adjudication rejects a legal press without spending', () => {
  const arena = new Arena({ positions: { red: { x: 1, y: 0 } } })
  assert.equal(arena.allowed('blue')[1], true)
  const events = step(arena, { blue: strike, red: { move: [1, 0], skill: 0 } })
  assert.deepEqual(
    events.map((e) => [e.tick, e.kind, e.source, e.amount]),
    [[2, 'rejected', 'blue', 0]],
  )
  assert.equal(arena.view().blue.cooldown, 0)
  assert.equal(arena.view().blue.energy, 100)
  assert.equal(arena.view().red.hp, 100)
  arena.dispose()
})

test('simultaneous lethal blows both land, cap overkill, and close once independent of seat arrival', () => {
  for (const actions of [
    { blue: strike, red: strike },
    { red: strike, blue: strike },
  ]) {
    const arena = new Arena({ hp: { blue: 1, red: 1 }, damage: 1 })
    const events = step(arena, actions)
    assert.deepEqual(
      events.filter((e) => e.kind === 'hit').map((e) => [e.source, e.amount]),
      [
        ['blue', 1],
        ['red', 1],
      ],
    )
    assert.deepEqual(
      events.filter((e) => e.kind === 'end').map((e) => e.winner),
      ['draw'],
    )
    assert.deepEqual([arena.view().blue.hp, arena.view().red.hp], [0, 0])
    assert.throws(() => arena.tick(idle, false), /ended/)
    arena.dispose()
  }
  const solo = new Arena({ hp: { red: 5 } })
  assert.equal(step(solo, { blue: strike, red: wait }).find((e) => e.kind === 'hit')?.amount, 5)
  solo.dispose()
})

test('posts occlude strikes and projectiles and stop dashes, while the GAS cost changes the next mask', () => {
  const arena = new Arena({
    dashCost: 60,
    obstacles: [{ x: 0, y: 0, radius: 0.1 }],
    projectiles: [{ source: 'blue', x: -0.5, y: 0, vx: 120, vy: 0, damage: 5 }],
  })
  assert.equal(arena.visible('blue'), false)
  assert.deepEqual(arena.allowed('blue'), [true, false, true])
  const events = step(arena, { blue: { move: [1, 0], skill: 2 }, red: wait })
  assert.ok(events.some((e) => e.kind === 'contact' && e.reason === 'Post0'))
  assert.equal(events.filter((e) => e.kind === 'cast').length, 1)
  assert.equal(arena.view().red.hp, 100)
  assert.ok(Math.abs(arena.view().blue.x + 0.3) < 1e-12)
  assert.equal(arena.view().blue.energy, 40)
  assert.deepEqual(arena.allowed('blue'), [true, false, false])
  arena.dispose()
})

test('a swept projectile hits at the requested tick, or misses after a lateral dash', () => {
  for (const ticks of [4, 12]) {
    const config: ArenaConfig = {
      projectiles: [{ source: 'blue', x: 0.5 - ticks * 0.5, y: 0, vx: 60, vy: 0, damage: 100 }],
    }
    const waitArena = new Arena(config)
    const dashArena = new Arena(config)
    assert.deepEqual(
      step(waitArena).map((e) => [e.kind, e.tick]),
      [
        ['contact', ticks],
        ['hit', ticks],
        ['end', ticks],
      ],
    )
    assert.equal(waitArena.view().red.hp, 0)
    const events = step(dashArena, { blue: wait, red: { move: [0, 1], skill: 2 } })
    assert.equal(
      events.some((e) => e.kind === 'hit'),
      false,
    )
    assert.equal(dashArena.view().red.hp, 100)
    waitArena.dispose()
    dashArena.dispose()
  }
})

test('GAS timers and shots survive JSON restoration and resume in two isolated forks for ten decisions', () => {
  const config: ArenaConfig = {
    seed: 71,
    projectiles: [{ source: 'red', x: 5, y: 0, vx: -10, vy: 0, damage: 7 }],
  }
  const source = new Arena(config)
  step(source, { blue: strike, red: wait })
  const saved = roundTrip(source.snapshot())
  assert.deepEqual(saved.airborne, [0])
  const second = new Arena(config, saved)
  const third = new Arena(config, saved)
  const all: ArenaEvent[] = []
  for (let i = 0; i < 10; i++) {
    const action = source.allowed('blue')[1] ? { blue: strike, red: wait } : idle
    const events = step(source, action)
    all.push(...events)
    for (const clone of [second, third]) {
      assert.deepEqual(step(clone, action), events)
      assert.deepEqual(clone.view(), source.view())
      assert.deepEqual(roundTrip(clone.snapshot()), roundTrip(source.snapshot()))
    }
  }
  assert.deepEqual(
    all.filter((e) => e.kind === 'hit').map((e) => [e.source, e.amount]),
    [
      ['red', 7],
      ['blue', 12],
    ],
  )
  assert.deepEqual(saved.airborne, [0])
  for (const arena of [source, second, third]) arena.dispose()
})

test('the physics checkpoint preserves an unconsumed projectile contact and a pending press', () => {
  const config: ArenaConfig = {
    projectiles: [{ source: 'red', x: 0, y: 0, vx: -100, vy: 0, damage: 3 }],
  }
  const source = new Arena(config)
  const actions = { blue: strike, red: wait }
  source.tick(actions, true)
  const checkpoint = roundTrip(source.snapshot())
  assert.deepEqual(checkpoint.contacts, [0])
  const other = new Arena(config, checkpoint)
  const events = other.tick(actions, false)
  assert.deepEqual(events, source.tick(actions, false))
  assert.deepEqual(
    events.filter((e) => e.kind === 'hit').map((e) => e.amount),
    [3, 12],
  )
  source.dispose()
  other.dispose()
})

test('invalid owner, altered deadline, missing GAS, duplicate shots and configuration changes fail closed', () => {
  const arena = new Arena()
  step(arena, { blue: strike, red: wait })
  const original = roundTrip(arena.snapshot())
  const alter = (saved: ArenaSnapshot) =>
    (
      saved.gas.processors![0].state as unknown as {
        actors: { effects: { sourceId: number; expiresAt: number; handle: { systemId: number } }[] }[]
      }
    ).actors[0].effects[0]
  for (const corrupt of [
    (s: ArenaSnapshot) => {
      alter(s).sourceId = 2
    },
    (s: ArenaSnapshot) => {
      alter(s).handle.systemId = 900
    },
    (s: ArenaSnapshot) => {
      alter(s).expiresAt = 999
    },
    (s: ArenaSnapshot) => {
      delete s.gas.processors
    },
    (s: ArenaSnapshot) => {
      s.airborne = [0, 0]
    },
    (s: ArenaSnapshot) => {
      s.ticks++
      s.ticks++
    },
    (s: ArenaSnapshot) => {
      s.config.dashCost = 25
    },
  ]) {
    const saved = structuredClone(original)
    corrupt(saved)
    assert.throws(() => new Arena({}, saved))
    assert.deepEqual(roundTrip(arena.snapshot()), original)
  }
  step(arena)
  assert.equal(arena.ticks, 24)
  arena.dispose()
})
