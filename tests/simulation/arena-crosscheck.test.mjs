import test from 'node:test'
import assert from 'node:assert/strict'
import { Simulation } from '../../packages/engine/src/simulation/driver.ts'
import { arenaSpace, rule } from '../../packages/engine/src/simulation/space.ts'
import { openLane } from '../../packages/engine/src/simulation/pool-lane.ts'

const wait = { blue: 0, red: 0 }
const json = (value) => JSON.parse(JSON.stringify(value))

function create(t, name = 'Duel') {
  const sim = new Simulation(name)
  t.after(() => sim.dispose())
  return sim
}

// Count the damage from each seat's original intent. The deliberately sequential
// control must disagree with a simultaneous exchange in either submission order.
test('one HP duel distinguishes simultaneous decisions from first-strike wins', (t) => {
  const config = { seed: 71, arena: { hp: { blue: 1, red: 1 }, damage: 1 } }
  for (const order of [
    ['blue', 'red'],
    ['red', 'blue'],
  ]) {
    const sim = create(t)
    const initial = sim.reset(config)
    const hp = { ...config.arena.hp }
    for (const source of order)
      if (hp[source]) hp[source === 'red' ? 'blue' : 'red'] -= config.arena.damage
    assert.deepEqual([hp[order[0]], hp[order[1]]], [1, 0])
    const actions = Object.fromEntries(order.map((seat) => [seat, 1]))
    const joint = sim.step(initial.token, actions)
    assert.deepEqual([joint.state.blue.hp, joint.state.red.hp], [0, 0])
    assert.deepEqual(
      joint.events.filter((e) => e.kind === 'end').map((e) => e.winner),
      ['draw'],
    )
    assert.equal(joint.tick, 2)
    assert.equal(joint.rewards.blue, -0.02 / 120)
    assert.equal(joint.rewards.red, joint.rewards.blue)
    const controlled = create(t)
    controlled.reset(config)
    let asks = 0
    const policy = {
      space: arenaSpace,
      version: 'strike',
      choose(view) {
        asks++
        return rule(view)
      },
    }
    const reversed = structuredClone(arenaSpace)
    reversed.seats[1].actions.reverse()
    assert.throws(() => controlled.play({ blue: policy, red: { ...policy, space: reversed } }), /space/)
    assert.equal(asks, 0)
    assert.deepEqual(controlled.observe(), initial)
    assert.deepEqual(controlled.play({ blue: policy, red: policy }), joint)
    assert.equal(asks, 2)
  }
})

test('4th and 12th tick victories publish exactly once with no post-terminal policy work', (t) => {
  for (const end of [4, 12]) {
    const sim = create(t)
    const delivered = []
    sim.subscribe((frame) => delivered.push(frame))
    sim.reset({
      seed: 71,
      limit: 120,
      arena: {
        positions: { blue: { x: -0.5, y: 0 }, red: { x: 0.5, y: 0 } },
        hp: { red: 20 },
        projectiles: [
          { source: 'blue', x: 0.5 - end * 0.5, y: 0, vx: 60, vy: 0, damage: 20 },
          { source: 'red', x: 0.5, y: 0, vx: -60, vy: 0, damage: 5 },
        ],
      },
    })
    let asks = 0
    const idle = {
      space: arenaSpace,
      version: 'wait',
      choose() {
        asks++
        return 0
      },
    }
    const f = sim.play({ blue: idle, red: idle })
    assert.deepEqual(
      [f.tick, f.ticks, f.atUs, f.reason, f.limitReached],
      [end, end, end === 4 ? 33333 : 100000, 'blue', false],
    )
    assert.deepEqual([f.state.blue.hp, f.state.red.hp], [95, 0])
    const { clock, arena } = sim.snapshot()
    assert.equal(arena.gas.tick, f.atUs)
    if (clock.kind === 'execution')
      assert.deepEqual(clock.cursor.state, {
        physics: end,
        combat: end / 2,
        decision: end === 12 ? 1 : 0,
      })
    assert.deepEqual(
      f.events.filter((e) => e.kind === 'hit').map((e) => [e.tick, e.amount]),
      [
        [2, 5],
        [end, 20],
      ],
    )
    // 20 dealt, 5 received, one win, 0.01 per second. No scoring helper.
    assert.ok(Math.abs(f.rewards.blue - (end === 12 ? 1.149 : 1.15 - 1 / 3000)) < 1e-12)
    assert.equal(sim.observe(), f)
    assert.throws(() => sim.play({ blue: idle, red: idle }), /inactive/)
    assert.equal(asks, 2)
    assert.deepEqual(delivered, [f])
    assert.deepEqual(sim.restore(json(sim.snapshot())).rewards, f.rewards)
    assert.deepEqual(delivered, [f])
  }
})

const config = {
  seed: 71,
  arena: { dashCost: 20, projectiles: [{ source: 'red', x: 4, y: 0, vx: -12, vy: 0, damage: 5 }] },
}

test('invalid histories and inconsistent ownership cannot replace a live generation', (t) => {
  const sim = create(t)
  const initial = sim.reset(config)
  const origin = sim.snapshot()
  let sent = 0
  sim.subscribe(() => sent++)
  sim.restore(json(origin))
  assert.equal(sent, 0)
  assert.equal(sim.observe().atUs, 0)
  assert.deepEqual(sim.observe().events, [])
  const live = sim.step(sim.observe().token, { blue: 1, red: 0 })
  const save = sim.snapshot()
  const corruptions = {
    version: (s) => s.version++,
    owner: (s) => (s.frame.token.world = 'Other'),
    gas: (s) => delete s.arena.gas,
    deadline: (s) => s.arena.gas.processors[0].state.actors[0].effects[0].expiresAt++,
    source: (s) => s.arena.gas.processors[0].state.actors[0].effects[0].sourceId++,
    stream: (s) => s.init.streams.combat++,
    spent: (s) => (s.frame.events[0].tick = 0),
    intent: (s) => (s.frame.input.actions.blue.skill = 77),
    missing: (s) => delete s.frame.input.actions.red,
    direction: (s) => (s.frame.input.actions.blue.move = [1, 1]),
    caster: (s) => (s.frame.events[0].source = 'red'),
    origin: (s) => (s.frame.events[0].target = 'blue'),
    order: (s) => {
      const ids = s.frame.events.map((e) => e.id)
      s.frame.events.reverse().forEach((e, i) => (e.id = ids[i]))
    },
    forged: (s) => (s.frame.events[1].kind = 'unknown'),
  }
  if (save.clock.kind === 'execution') corruptions.generation = (s) => s.frame.token.generation++
  for (const [field, edit] of Object.entries(corruptions)) {
    const broken = json(save)
    edit(broken)
    assert.throws(() => sim.restore(broken), { code: 'simulation.snapshot' }, field)
    assert.deepEqual(sim.snapshot(), save, field)
  }
  assert.equal(sent, 1)
  assert.equal(sim.step(live.token, wait).tick, 24)
  assert.equal(sent, 2)
  assert.ok(live.token.generation > initial.token.generation)
})

// Compare the entire arena including random streams, GAS timers, physics and
// observation history. Only explicitly rebound owner generations may differ.
function compare(checkpoint, actual, where) {
  const expected = structuredClone(checkpoint)
  const generation = actual.frame.token.generation
  expected.frame.token.generation = generation
  if (expected.clock.kind === 'execution') {
    const execution = expected.clock.cursor.execution
    execution.scope.generation = generation
    execution.state.clocks[0].request.scope.generation = generation
  }
  assert.deepEqual(
    actual,
    expected,
    JSON.stringify({
      where,
      token: actual.frame.token,
      tick: actual.frame.tick,
      input: actual.frame.input,
    }),
  )
}

test('odd limits retain pending or rejected presses across JSON on each available clock', (t) => {
  const sim = create(t)
  sim.reset({ seed: 71 })
  for (const timing of new Set(['fixed', sim.inspect().timing])) {
    for (const limit of [1, 3]) {
      const first = sim.reset({
        seed: 71,
        timing,
        limit,
        arena: { speed: 60, friction: 1, positions: { blue: { x: -0.5, y: 0 }, red: { x: 0.5, y: 0 } } },
      })
      const frame = sim.step(first.token, { blue: { skill: 1, move: [-1, 1] }, red: 0 })
      const saved = sim.snapshot()
      assert.equal(frame.reason, 'limit')
      assert.equal(frame.tick, limit)
      assert.equal(saved.clock.kind, timing)
      assert.equal(saved.arena.pressed.blue, limit === 1 ? 1 : 0)
      assert.deepEqual(
        frame.events.map((e) => [e.tick, e.kind, e.reason]),
        limit === 1 ? [] : [[2, 'rejected', 'strike.unavailable']],
      )
      const restored = sim.restore(json(saved))
      compare(saved, sim.snapshot(), { timing, limit })
      const broken = json(saved)
      if (limit === 1) broken.arena.pressed.blue = 0
      else broken.frame.events[0].reason = 'dash.unavailable'
      assert.throws(() => sim.restore(broken), { code: 'simulation.snapshot' })
      assert.throws(() => sim.step(restored.token, wait), { code: 'simulation.terminal' })
    }
  }
})

test('checkpoint in flight continues across isolated forks, JSON and a fresh worker without paying a hit twice', async (t) => {
  const sim = create(t),
    restored = create(t)
  const initial = sim.reset(config)
  const delivered = []
  sim.subscribe((f) => delivered.push(f))
  const first = sim.step(initial.token, { blue: 1, red: 0 })
  assert.equal(first.rewards.blue, 0.119)
  const saved = sim.snapshot()
  const copy = json(saved)
  assert.deepEqual(copy.arena.airborne, [0])
  assert.ok(copy.frame.state.blue.cooldown > 0)
  assert.deepEqual(copy.clock.kind, saved.clock.kind)
  restored.restore(copy)
  const forks = [sim.fork(), sim.fork()]
  for (const fork of forks) {
    t.after(() => fork.dispose())
    assert.throws(() => fork.subscribe(() => {}), /predictive/)
  }
  const worker = openLane(0, 1, false, () => {})
  t.after(() => worker.close())
  let request = 0
  async function run(command, recover) {
    const work = {
      world: sim.world,
      generation: first.token.generation,
      checkpointEvery: 1,
      command: { slot: 0, ...command },
      recover,
    }
    const reply = await worker.send({ request: ++request, jobs: [work] })
    assert.ok(reply.thread > 0)
    assert.equal(reply.request, request)
    assert.equal(reply.rows[0].row.ok, true)
    return reply.rows[0]
  }
  const recovery = await run({ kind: 'observe' }, { saved: copy, frame: copy.frame, steps: [] })
  let token = recovery.recovered
  assert.ok(token.generation > first.token.generation)
  const distinct = new Set(first.events.map((e) => e.id))
  for (let turn = 0; turn < 10; turn++) {
    const actions = turn === 8 ? { blue: 1, red: 0 } : wait
    for (const candidate of [restored, ...forks]) candidate.step(candidate.observe().token, actions)
    const row = await run({ kind: 'step', token, actions })
    token = row.row.value.token
    assert.equal(delivered.length, turn + 1)
    const frame = sim.step(sim.observe().token, actions)
    for (const event of frame.events) {
      assert.ok(!distinct.has(event.id))
      distinct.add(event.id)
    }
    const expected = sim.snapshot()
    compare(expected, row.saved, 'worker')
    for (const [i, candidate] of [restored, ...forks].entries())
      compare(expected, candidate.snapshot(), i)
  }
  assert.equal(delivered.length, 11)
  assert.deepEqual(
    delivered
      .flatMap((f) => f.events)
      .filter((e) => e.kind === 'hit')
      .map((e) => [e.source, e.amount]),
    [
      ['blue', 12],
      ['red', 5],
      ['blue', 12],
    ],
  )
  assert.throws(() => restored.reset({ seed: 71, arena: { dashCost: -1 } }))
  assert.equal(restored.inspect().init.settings.dashCost, 20)
  restored.reset({ seed: 71, arena: { dashCost: 25 } })
  for (const source of [sim, ...forks, restored]) {
    const f = source.step(source.observe().token, { blue: 5, red: 0 })
    assert.equal(f.state.blue.energy, source === restored ? 75 : 80)
  }
})
