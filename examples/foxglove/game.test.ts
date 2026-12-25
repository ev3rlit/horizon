import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { animateFox, flashes, hudValues } from './presentation'
import assert from 'node:assert/strict'
import { choose, createRun, dashDelay, reroll, step, type Run } from './game'
import { meadow, plan, shrines, upgrades, type Skill } from './rules'
const idle = { x: 0, z: 0, dash: false }
function fixture() {
  const s = createRun()
  s.mode = 'play'
  s.spawn = 1000
  s.enemies = []
  s.drops = []
  return s
}
function learn(s: Run, k: Skill) {
  s.stats.send('collect', s.stats.read('cost'))
  s.stats.send(`learn${k}`)
}
test('Everlight declarations round trip, enforce costs, clamp damage and healing', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(plan.ir)), plan.ir)
  const s = fixture()
  s.stats.send('learnbolt')
  assert.equal(s.stats.read('bolt'), 1)
  learn(s, 'heart')
  s.stats.send('heal', 90)
  assert.equal(s.stats.read('hp'), 120)
  s.stats.send('hurt', 125)
  assert.equal(s.stats.read('hp'), 0)
})
test('ready, pause, and level choices freeze the simulation; dash respects cooldown and map extent', () => {
  const s = createRun()
  step(s, idle)
  assert.equal(s.frame, 0)
  step(s, { x: 1, z: 0, dash: true })
  const remaining = s.hero.cooldown
  s.mode = 'pause'
  step(s, idle)
  assert.equal(s.hero.cooldown, remaining)
  s.mode = 'play'
  step(s, { ...idle, dash: true })
  assert.ok(s.hero.cooldown < remaining)
  const a = fixture()
  for (let i = 0; i < 700; i++) step(a, { x: 1, z: 0, dash: false })
  assert.equal(a.hero.x, meadow.x)
  assert.ok(meadow.x >= 38 && meadow.z >= 27)
})
test('each shrine pays once, draws unique cards, and supports rerolling without spending XP', () => {
  const s = fixture()
  for (const w of shrines) {
    s.stats.place(w.x, w.z)
    step(s, idle)
    assert.equal(s.mode, 'choose')
    assert.equal(new Set(s.choices).size, 3)
    const before = s.frame,
      original = s.choices.slice()
    step(s, idle)
    assert.equal(s.frame, before)
    reroll(s)
    assert.ok(s.choices.every((k) => !original.includes(k)))
    choose(s, original[0])
    assert.equal(s.mode, 'choose')
    choose(s, s.choices[0])
    step(s, idle)
    assert.equal(s.mode, 'play')
    assert.equal(s.rerolls, 1)
    assert.ok(s.vacuum > 0)
  }
  assert.equal(s.stats.read('level'), 1 + shrines.length)
})
test('ice doubles chain damage and thorns pair with wisps for a quicker dash', () => {
  const s = fixture()
  const target = { ...createRun().enemies[0], x: 2, z: 0, hp: 50 }
  s.enemies = [target]
  for (const k of ['ice', 'chain', 'thorn', 'wisp'] as const) learn(s, k)
  s.stats.send('bolt')
  target.burn = 2
  step(s, idle)
  assert.equal(target.hp, 28)
  assert.ok(target.slow > 0)
  assert.equal(dashDelay(s), 1.44)
  step(s, { x: 1, z: 0, dash: true })
  step(s, idle)
  assert.equal(target.hp, 6)
})
test('shield absorbs one hit; comet waits before impact and is triggered by nova', () => {
  const s = fixture()
  for (const k of ['comet', 'nova', 'shell'] as const) learn(s, k)
  s.launch('seed', { x: 0, z: 0, vx: 0, vz: 0, life: 1 })
  s.enemies = [{ ...createRun().enemies[0], x: 6, z: 0, hp: 34 }]
  s.stats.advance(60)
  s.stats.send('bolt')
  s.stats.send('comet')
  step(s, idle)
  assert.equal(s.stats.read('hp'), 100)
  assert.equal(s.blocked, false)
  assert.equal(s.fields[0].kind, 'comet')
  assert.equal(s.stats.read('kills'), 0)
  for (let j = 0; j < 43; j++) step(s, idle)
  assert.equal(s.stats.read('kills'), 1)
})
test('the fifth wave spawns one boss, telegraphs the slam and fires radial shots', () => {
  const s = fixture()
  s.stats.advance(96 * 60 - 1)
  s.wave = 3
  for (let i = 0; i < 145; i++) step(s, idle)
  assert.equal(s.enemies.filter((e) => e.kind === 'elder').length, 1)
  assert.ok(s.warning > 0)
  assert.ok(s.seeds.length >= 10)
})
test('the engine clock, HUD and simulation share one run and reject terminal restarts', () => {
  const s = fixture()
  s.stats.advance(1439)
  assert.equal(s.stats.read('wave'), 0)
  step(s, { ...idle, x: 1, dash: true })
  const values = hudValues(s)
  assert.equal(values['Fox.wave'], 1)
  assert.equal(values['Fox.frame'], 1440)
  assert.equal(values['Fox.cooldown'], dashDelay(s))
  assert.equal(s.stats.run.tick, 24_000_000)
  s.stats.send('hurt', 30)
  assert.equal(hudValues(s)['Fox.healthRatio'], 0.7)
  s.mode = 'loss'
  s.mode = 'play'
  step(s, idle)
  assert.equal(s.mode, 'loss')
  assert.equal(s.frame, 1440)
})
test('every missile is an entity of the running game, and firing never links the game again', () => {
  const s = createRun()
  const { run } = s.stats
  let most = 0
  for (let i = 0; i < 3000 && s.mode !== 'loss'; i++) {
    step(s, { x: Math.cos(i / 111), z: Math.sin(i / 111), dash: false })
    while (s.mode === 'choose') choose(s, s.choices[0])
    assert.equal(run.query('shot').length, s.shots.length)
    assert.equal(run.query('seed').length, s.seeds.length)
    most = Math.max(most, s.shots.length + s.seeds.length)
  }
  const { revised, relinked } = run.structuralWork()
  assert.ok(most > 3 && revised > 100)
  assert.deepEqual(relinked, {})
  // A free name is used again, but the new missile joins the end of its flock.
  s.fly('shot', () => true)
  const still = { x: 0, z: 0, vx: 0, vz: 0, life: 1 }
  s.launch('shot', still, { ...still, x: 1 }, { ...still, x: 2 })
  s.fly('shot', (b) => b.x === 1)
  s.launch('shot', { ...still, x: 3 })
  assert.deepEqual(run.query('shot'), ['shot1', 'shot3', 'shot2'])
  assert.deepEqual(
    s.shots.map((b) => b.x),
    [0, 2, 3],
  )
  run.dispose()
})
test('the ranged behavior selects aimed, radial and enraged patterns', () => {
  const { stats } = createRun()
  assert.deepEqual(stats.aim('bud', 12), { count: 1, speed: 6.3, reload: 3.4 })
  assert.equal(stats.aim('elder', 700).count, 10)
  assert.equal(stats.aim('elder', 699).count, 16)
  assert.equal(stats.aim('bud', 1).count, 1)
})
test('clip and effect curves reproduce the gait, flash size and expiry', () => {
  const gait = animateFox(105, true)
  assert.ok(Math.abs(gait.stride - Math.sin(105 * 16)) < 1e-10)
  assert.equal(animateFox(0.1, false).stride, 0)
  const pulse = flashes.get('spark')!
  const middle = pulse.sample(0.2)
  assert.ok(middle.ok)
  assert.equal(middle.value.layers[0].radius, 0.038)
  assert.equal(middle.value.layers[0].opacity, 0.5)
  const end = pulse.sample(0.4)
  assert.ok(end.ok)
  assert.equal(end.value.layers.length, 0)
})
function play(moving: boolean) {
  const effects = createHash('sha256')
  const s = createRun()
  s.mode = 'play'
  for (let i = 0; i < 10000 && s.mode === 'play'; i++) {
    step(s, moving ? { x: Math.cos(i / 111), z: Math.sin(i / 111), dash: false } : idle)
    while ((s as Run).mode === 'choose') choose(s, s.choices[0])
    effects.update(JSON.stringify(s.effects))
    s.effects.length = 0
  }
  for (const k of Object.keys(upgrades) as Skill[]) assert.ok(s.stats.read(k) <= upgrades[k].max)
  return { mode: s.mode, frame: s.frame, kills: s.stats.read('kills'), effects: effects.digest('hex') }
}
test('fixed-seed full runs: standing still is lethal, moving can win reproducibly', () => {
  assert.deepEqual(play(false), {
    mode: 'loss',
    frame: 4135,
    kills: 168,
    effects: '4f357c2297951156e7b860290fe4bb7139e646efe73406b65fe11af7accacfe3',
  })
  const win = play(true)
  assert.deepEqual(win, {
    mode: 'victory',
    frame: 7069,
    kills: 368,
    effects: '5d6d7764445107e7208d2c2f37919f1c768a99cd19575605dad8a5ec163b88c3',
  })
  assert.deepEqual(play(true), win)
})
