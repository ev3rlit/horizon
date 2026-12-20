import { test } from 'node:test'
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
    s.hero.x = w.x
    s.hero.z = w.z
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
  s.fire = 2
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
  s.seeds.push({ x: 0, z: 0, vx: 0, vz: 0, life: 1 })
  s.enemies = [{ ...createRun().enemies[0], x: 6, z: 0, hp: 34 }]
  s.fire = 4
  s.pulse = 0
  s.meteor = 20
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
  s.frame = 96 * 60 - 1
  s.wave = 3
  for (let i = 0; i < 145; i++) step(s, idle)
  assert.equal(s.enemies.filter((e) => e.kind === 'elder').length, 1)
  assert.ok(s.warning > 0)
  assert.ok(s.seeds.length >= 10)
})
function play(moving: boolean) {
  const s = createRun()
  s.mode = 'play'
  for (let i = 0; i < 10000 && s.mode === 'play'; i++) {
    step(s, moving ? { x: Math.cos(i / 111), z: Math.sin(i / 111), dash: false } : idle)
    while ((s as Run).mode === 'choose') choose(s, s.choices[0])
    s.effects.length = 0
  }
  for (const k of Object.keys(upgrades) as Skill[]) assert.ok(s.stats.read(k) <= upgrades[k].max)
  return { mode: s.mode, frame: s.frame, kills: s.stats.read('kills') }
}
test('fixed-seed full runs: standing still is lethal, moving can win reproducibly', () => {
  assert.equal(play(false).mode, 'loss')
  const win = play(true)
  assert.equal(win.mode, 'victory')
  assert.deepEqual(play(true), win)
})
