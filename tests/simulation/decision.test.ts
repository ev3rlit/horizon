import test from 'node:test'
import assert from 'node:assert/strict'
import {
  Simulation,
  ended,
  type Config,
  type Joint,
  type Frame,
} from '../../packages/engine/src/simulation/driver.js'
import {
  arenaSpace,
  deviceInput,
  encodeView,
  decodeAction,
  rule,
  score,
} from '../../packages/engine/src/simulation/space.js'
import { initialize } from '../../packages/engine/src/simulation/init.js'
import { deadline } from '../../packages/engine/src/worlds/clock.js'
import { Arena } from '../../packages/engine/src/simulation/arena.js'

test('a partial fault reports its last committed tick and isolates the owner without publishing', (t) => {
  const sim = new Simulation('fault')
  const initial = sim.reset({ seed: 71 })
  const saved = sim.snapshot()
  let count = 0
  sim.subscribe(() => count++)
  sim.act(initial.token, { blue: 0, red: 0 })
  assert.equal(sim.advance(3), undefined)
  const fail = t.mock.method(Arena.prototype, 'tick', () => {
    throw Error('failed physics')
  })
  assert.throws(() => sim.advance(), { code: 'simulation.turn', committed: 3, quarantined: true })
  assert.throws(() => sim.observe(), /inactive/)
  assert.throws(() => sim.snapshot(), /inactive/)
  assert.equal(count, 0)
  fail.mock.restore()
  const recovered = sim.restore(saved)
  assert.equal(sim.step(recovered.token, { blue: 0, red: 0 }).tick, 12)
  assert.equal(count, 1)
  sim.dispose()
})

const idle = { blue: 0, red: 0 },
  seed = 71

test('manual, maximal, 24/60/144 fps pacing deliver identical closed decisions', () => {
  function run(fps: number, timing?: Config['timing']) {
    const sim = new Simulation('duel')
    let f = sim.reset(timing ? { seed, timing } : { seed })
    const frames: Frame[] = []
    let frame = 0,
      tick = 0
    while (frames.length < 10) {
      let funded = fps ? Math.floor((++frame * 120) / fps) - tick : 120 - tick
      while (funded > 0) {
        if (tick % 12 === 0) sim.act(f.token, { blue: 3, red: 0 })
        const budget = Math.min(12 - (tick % 12), funded)
        const done = sim.advance(budget)
        tick += budget
        funded -= budget
        if (done) {
          f = done
          frames.push(f)
        }
      }
    }
    assert.equal(f.tick, 120)
    assert.equal(f.atUs, 1e6)
    const clock = sim.snapshot().clock
    if (clock.kind === 'execution')
      assert.deepEqual((clock.cursor as { state: unknown }).state, {
        physics: 120,
        combat: 60,
        decision: 10,
      })
    sim.dispose()
    return frames
  }
  const reference = run(0, 'fixed')
  for (const fps of [0, 24, 60, 144]) assert.deepEqual(run(fps), reference)
})

test('one reservation and one edge, late and malformed joint input cannot advance the owner', () => {
  const sim = new Simulation('duel')
  const initial = sim.reset({ seed })
  const f = sim.step(initial.token, idle)
  const before = sim.snapshot()
  assert.equal(f, sim.observe())
  assert.throws(() => sim.act(f.token, idle, 100000), /lateInput/)
  for (const bad of [{ blue: 1 }, { blue: NaN, red: 0 }, { blue: 27, red: 1 }])
    assert.throws(() => sim.act(f.token, bad as Joint))
  assert.throws(() => sim.step(initial.token, idle), /stale/)
  assert.deepEqual(sim.snapshot(), before)
  let receipts = 0
  sim.subscribe(() => {
    throw Error('observer')
  })
  sim.subscribe(() => receipts++)
  sim.act(f.token, { blue: 4, red: 0 }, 108333)
  assert.throws(() => sim.snapshot(), /pending/)
  for (const budget of [0, 1, 2, 8]) {
    assert.equal(sim.advance(budget), undefined)
    assert.equal(sim.observe(), f)
    assert.equal(receipts, 0)
    assert.throws(() => sim.snapshot(), /pending/)
  }
  const next = sim.advance(1)!
  assert.equal(next.input?.atUs, 108333)
  assert.equal(next.state.red.hp, 88)
  assert.deepEqual(
    next.events.filter((e) => e.kind === 'cast').map((e) => deadline(e.tick, 120)),
    [116667],
  )
  assert.equal(receipts, 1)
  assert.deepEqual(sim.inspect().warnings, ['simulation.observer'])
  assert.equal(next.views.blue.mask.filter(Boolean).length, 18)
  assert.throws(() => sim.step(next.token, { blue: 1, red: 0 }), /mask/)
  assert.throws(() => sim.step(f.token, idle), /stale/)
  const token = sim.reset({ seed }).token
  assert.notEqual(token.generation, f.token.generation)
  assert.throws(() => sim.step(f.token, idle), /stale/)
  sim.dispose()
})
test('device and rule controllers use a shared space and cannot read another seat', () => {
  const pad = deviceInput()
  pad.push({ move: [0, 0], skill: 1 })
  pad.push({ move: [0, 0], skill: 1 })
  const sim = new Simulation('duel'),
    replay = new Simulation('duel')
  const config = { seed, arena: { hp: { blue: 1, red: 1 }, damage: 1 } }
  sim.reset(config)
  replay.reset(config)
  const red = { space: arenaSpace, version: 'rule-v1', choose: rule },
    blue = { ...red, version: 'human-v1', choose: () => pad.read() }
  const space = structuredClone(arenaSpace)
  space.seats[0].actions.reverse()
  assert.throws(() => sim.play({ blue, red: { ...red, space } }), /space/)
  const end = sim.play({ blue, red })
  assert.equal(pad.read().skill, 0)
  assert.equal(end.reason, 'draw')
  assert.equal(end.events.filter((e) => e.kind === 'end').length, 1)
  assert.deepEqual(replay.step(replay.observe().token, { red: 1, blue: 1 }), end)
  assert.throws(() => sim.play({ blue, red }))
  assert.equal(ended(end), true)
  sim.dispose()
  replay.dispose()
})
test('visible rows precede stable sorting and padding, analog projection and mask have distinct semantics', () => {
  const me = { x: 0, y: 0, hp: 100, energy: 90 }
  const enemies = [
    { id: 'b', ...me, visible: true, x: 1 },
    { id: 'a', ...me, visible: true, y: 1 },
  ]
  const clean = encodeView(me, enemies, 0)
  assert.deepEqual(clean.slice(-4), [1, 1, 0, 0])
  assert.equal(clean[2], 0)
  assert.deepEqual(
    encodeView(me, [{ ...me, id: 'hidden', visible: false }, ...enemies.reverse()], 0),
    clean,
  )
  assert.throws(() => encodeView({ ...me, hp: NaN }, [], 0))
  for (let i = 0; i < 27; i++) {
    const a = decodeAction(i)
    assert.equal(a.skill, i % 3)
    assert.ok(Math.hypot(...a.move) <= 1 + 1e-10)
  }
})
test('early victory, limit coincidence and actual damage scoring close only once', () => {
  for (const tick of [4, 12]) {
    const sim = new Simulation('duel')
    const frame = sim.reset({
      seed,
      limit: tick,
      arena: {
        hp: { red: 20 },
        positions: { blue: { x: -0.5, y: 0 }, red: { x: 0.5, y: 0 } },
        projectiles: [
          { source: 'blue', x: 0.5 - tick * 0.5, y: 0, vx: 60, vy: 0, damage: 8 },
          { source: 'red', x: 0.5, y: 0, vx: -60, vy: 0, damage: 5 },
        ],
      },
    })
    const result = sim.step(frame.token, { blue: 1, red: 0 })
    assert.equal(result.ticks, tick)
    assert.equal(result.reason, 'blue')
    assert.equal(result.limitReached, true)
    const totals = score(result.events, tick, result.reason, 'blue')
    assert.equal(totals.dealt, 20)
    assert.equal(totals.taken, 5)
    if (tick === 12) assert.equal(totals.reward, 1.149)
    assert.throws(() => sim.step(result.token, idle), /terminal/)
    const branch = sim.fork()
    assert.equal(branch.observe().reason, 'blue')
    branch.dispose()
    sim.dispose()
  }
})
test('one seed key isolates layout, combat and repeated generation, invalid replacement is atomic', () => {
  const config = { seed, episode: 8, layout: { count: 2 }, arena: { dashCost: 20 } }
  const sim = new Simulation('duel')
  const first = sim.reset(config)
  for (let i = 0; i < 100; i++) {
    initialize({ seed: i, layout: { count: 4 } })
    const next = sim.reset(config)
    assert.deepEqual(next.state, first.state)
    assert.equal(next.token.generation, i + 2)
  }
  const saved = sim.snapshot()
  assert.equal(saved.init.settings.dashCost, 20)
  assert.equal(saved.init.settings.obstacles?.length, 2)
  assert.throws(() => sim.reset({ seed, arena: { dashCost: -1 } }))
  assert.deepEqual(sim.snapshot(), saved)
  const alt = sim.fork()
  sim.reset({ ...config, arena: { dashCost: 25 } })
  assert.equal(sim.inspect().init.settings.dashCost, 25)
  assert.equal(alt.inspect().init.settings.dashCost, 20)
  const bad = initialize({ seed, layout: { count: 5, radius: 10 } })
  assert.equal(bad.attempts, 8)
  assert.equal(bad.fallback, 'no-clear-path')
  assert.deepEqual(bad.settings.obstacles, [])
  sim.dispose()
  alt.dispose()
})
test('a JSON save preserves observation history and a live projectile, without replaying subscriptions', () => {
  const sim = new Simulation('duel')
  let live = 0
  sim.subscribe(() => live++)
  const f = sim.reset({
    seed,
    arena: { projectiles: [{ source: 'red', x: 4, y: 0, vx: -12, vy: 0, damage: 5 }] },
  })
  sim.step(f.token, { blue: 1, red: 0 })
  const saved = sim.snapshot(),
    json = () => JSON.parse(JSON.stringify(saved))
  const copy = new Simulation('duel'),
    sibling = sim.fork(),
    other = sim.fork()
  copy.restore(json())
  assert.notEqual(sibling.observe().token.generation, other.observe().token.generation)
  assert.throws(() => other.step(sibling.observe().token, idle), /stale/)
  assert.throws(() => sibling.subscribe(() => {}), /predictive/)
  assert.deepEqual(sim.snapshot(), saved)
  for (const edit of [
    (s: ReturnType<typeof json>) => s.version++,
    (s: ReturnType<typeof json>) => delete s.arena.gas,
    (s: ReturnType<typeof json>) => (s.frame.token.world = 'foreign'),
    (s: ReturnType<typeof json>) => s.clock.tick++,
    (s: ReturnType<typeof json>) => (s.frame.views.red.observation[14] = 0),
    (s: ReturnType<typeof json>) => s.init.settings.dashCost++,
    (s: ReturnType<typeof json>) => (s.frame.rewards.red = 100),
  ]) {
    const bad = json()
    edit(bad)
    assert.throws(() => sim.restore(bad), /snapshot/)
    assert.deepEqual(sim.snapshot(), saved)
  }
  const step = (s: Simulation, actions = idle) => {
    const next = s.step(s.observe().token, actions)
    return { ...next, token: { ...next.token, generation: 0 } }
  }
  step(other, { blue: 5, red: 0 })
  assert.deepEqual(sim.snapshot(), saved)
  for (let i = 0; i < 10; i++) {
    const a = step(copy),
      b = step(sibling)
    assert.deepEqual(a, b)
    assert.equal(live, i + 1)
    assert.deepEqual(a, step(sim))
  }
  assert.equal(sim.observe().state.blue.hp, 95)
  for (const s of [copy, sibling, other, sim]) s.dispose()
})
