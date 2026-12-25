import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileGame } from '../../packages/engine/src/composition/index'
import {
  spells,
  gameplay,
  inspectAbility,
  type ExecutionReport,
} from '../../packages/engine/src/gameplay/index'
import { createRun, restoreRun, step, choose, reroll, type Run } from './game'
import { abilities, forestContent, ForestStrike } from './combat'
import { plan, foxOptions } from './rules'
const circle = (i: number) => ({ x: Math.cos(i / 111), z: Math.sin(i / 111), dash: false })
const still = { x: 0, z: 0, dash: false }
const save = (s: Run) => JSON.parse(JSON.stringify(s.stats.run.snapshot()))
function play(s: Run) {
  step(s, circle(s.frame))
  while (s.mode === 'choose') choose(s, s.choices[0])
}
function compare(s: Run, frames = 150) {
  const checkpoint = save(s)
  const branch = restoreRun(checkpoint)
  assert.deepEqual(branch.effects, [])
  assert.deepEqual(save(branch), checkpoint)
  assert.deepEqual(
    branch.enemies.map((e) => [e.id, e.owner, e.hp, e.slow]),
    s.enemies.map((e) => [e.id, e.owner, e.hp, e.slow]),
  )
  s.effects.length = 0
  for (let i = 0; i < frames; i++) {
    play(s)
    play(branch)
    assert.deepEqual(branch.effects.splice(0), s.effects.splice(0), 'presentation at frame ' + s.frame)
  }
  assert.deepEqual(save(branch), save(s))
  const module = branch.stats.run.processor(abilities)
  branch.stats.run.dispose()
  assert.ok(Object.values(module.resources()).every((n) => n === 0))
}
test('same hero, different formation, projectile and drop produce distinct next ticks', () => {
  const first = createRun()
  first.mode = 'play'
  const second = restoreRun(save(first))
  second.enemies[0].x += 0.5
  second.launch('shot', { x: second.enemies[0].x, z: second.enemies[0].z, vx: 0, vz: 0, life: 1 })
  second.drops.push({ x: 0, z: 0, xp: 1 })
  const one = save(first),
    two = save(second)
  const hero = ({ stats: { run } }: Run) => run.fields('Fox').map((field) => run.read(field.ref))
  assert.deepEqual(hero(first), hero(second))
  assert.equal(two.game.entities.length, one.game.entities.length + 1)
  assert.notDeepEqual(one.processors, two.processors)
  const a = restoreRun(one),
    b = restoreRun(two)
  step(a, still)
  step(b, still)
  assert.equal(b.stats.read('kills'), a.stats.read('kills') + 1)
  assert.equal(b.stats.read('xp'), a.stats.read('xp') + 1)
  two.processors.find((p: { id: string }) => p.id === 'Forest').state.enemies[0].owner = 1000
  assert.throws(() => restoreRun(two))
  for (const game of [first, second, a, b]) game.stats.run.dispose()
})
test('the mid-flight cast and a frozen choice with reroll resume without repeating any effects', () => {
  const s = createRun()
  step(s, circle(0))
  assert.ok(s.shots.length > 0)
  compare(s, 5)
  while (s.mode === 'play' && s.frame < 1200) step(s, circle(s.frame))
  assert.equal(s.mode, 'choose')
  const branch = restoreRun(save(s)),
    before = save(branch)
  step(branch, still)
  assert.deepEqual(save(branch), before)
  reroll(s)
  reroll(branch)
  assert.deepEqual(s.choices, branch.choices)
  choose(s, s.choices[0])
  choose(branch, branch.choices[0])
  assert.deepEqual(save(branch), save(s))
  branch.stats.run.dispose()
  compare(s)
  s.stats.run.dispose()
})
test('shield consumption is saved before a second projectile and an expiring field', () => {
  const s = createRun()
  s.mode = 'play'
  s.stats.send('collect', s.stats.read('cost'))
  s.stats.send('learnshell')
  // A blessing itself grants 0.55 s of invulnerability before the ward can break.
  for (let i = 0; i < 40; i++) step(s, still)
  s.effects.length = 0
  s.launch('seed', { x: 0, z: 0, vx: 0, vz: 0, life: 1 })
  step(s, still)
  assert.ok(s.effects.some((e) => e.kind === 'block'))
  assert.equal(s.blocked, false)
  assert.equal(s.stats.read('hp'), 100)
  s.launch('seed', { x: 0, z: 0, vx: 0, vz: 0, life: 1 })
  s.fields.push({ kind: 'ice', r: 2, x: s.enemies[0].x, z: s.enemies[0].z, life: 0.15 })
  compare(s, 68)
  s.stats.run.dispose()
})
test('a real journey to the fifth wave restores the slam point, remaining warning, attempts and kills', () => {
  const s = createRun()
  while (s.frame < 6500 && !s.warning && (s.mode === 'play' || s.mode === 'ready')) {
    play(s)
    s.effects.length = 0
  }
  assert.ok(s.warning > 0)
  assert.ok(s.enemies.some((e) => e.kind === 'elder'))
  compare(s, 300)
  s.stats.run.dispose()
})
test('the first bolt reports its actual target, change and spell, and a derived strike leaves the original intact', () => {
  const reduced = spells.compose(spells.contactDamage, 'WeakHit', spells.damage(2))
  const weakBolt = spells.compose(
    ForestStrike,
    'WeakBolt',
    spells.replace(spells.byLabel('Contact'), spells.apply(spells.target(), reduced)),
  )
  const replacement = gameplay({
    ...spells.install({ ...forestContent, scheduling: 'sample' }, weakBolt),
    actors: [{ id: 'Guardian', attributes: [], grants: [weakBolt.id] }],
  })
  const other = compileGame(
    {
      ...plan.ir,
      processors: plan.ir.processors!.map((x) => (x.id === 'Gameplay' ? replacement.processors![0] : x)),
    },
    foxOptions,
  )
  assert.equal(inspectAbility(other.ir, { kind: 'Ability', id: 'WeakBolt' }).root, 'Impact')
  assert.equal(inspectAbility(other.ir, { kind: 'Effect', id: reduced.id }).root, 'Impact.Damage')
  for (const compiled of [plan, other, plan]) {
    const s = createRun(41, compiled)
    s.mode = 'play'
    const api = s.stats.run.processor(abilities)
    const notes: ExecutionReport[] = []
    for (const e of s.enemies)
      api.resolveSystem(e.owner!)!.observe((n) => {
        if (n.tag === 'Executed') notes.push(n.payload as ExecutionReport)
      })
    for (let i = 0; i < 60 && !notes.length; i++) step(s, still)
    const report = notes[0]
    assert.equal(report.combat?.sourceObject, 'bolt')
    assert.equal(report.combat?.hit?.targetId, report.targetId)
    assert.deepEqual(report.assetTags, ['Damage.Contact'])
    const change = report.changes.find((c) => c.attribute === 'Health')!
    const power = change.before!.current - change.after!.current
    assert.equal(power, compiled === other ? 2 : 12)
    assert.equal(s.effects.find((e) => e.kind === 'spark')!.value, power)
    if (compiled === other) {
      assert.equal(api.resolveSystem(report.targetId)?.snapshot().tags['State.Flinch'], 1)
      // Missiles may differ from the declared game. Rules may not.
      s.launch('shot', { x: 0, z: 0, vx: 1, vz: 0, life: 1 })
      assert.throws(() => restoreRun(save(s)), /Different forest rules/)
    }
    s.stats.run.dispose()
  }
})

for (const fault of ['seed', 'clock', 'wave', 'serial', 'shrine', 'choice']) {
  test('rejected forest checkpoint · ' + fault, (t) => {
    const s = createRun(51)
    t.after(() => s.stats.run.dispose())
    step(s, circle(0))
    if (fault === 'choice') {
      // A card cannot be issued before enough experience is available.
      s.mode = 'choose'
      s.choices = ['heart']
    }
    const before = save(s)
    const broken = structuredClone(before)
    const field = broken.processors.find((p: { id: string }) => p.id === 'Forest').state
    switch (fault) {
      case 'seed':
        field.seed++
        break
      case 'clock':
        broken.tick++
        break
      case 'wave':
        field.wave++
        break
      case 'serial':
        field.serial = field.enemies.at(-1).id
        break
      case 'shrine':
        field.wells.pop()
        break
    }
    assert.throws(() => restoreRun(broken), /Invalid forest checkpoint/)
    assert.deepEqual(save(s), before)
  })
}

test('branch lightning follows the pushed body, doubles only a frozen link and resumes the same formation', () => {
  const run = createRun(41)
  run.enemies = run.enemies.slice(0, 4)
  for (const [i, e] of run.enemies.entries()) {
    e.x = 2 + 5.85 * i
    e.z = 0
    e.hp = 80
  }
  run.combat.mark(run.enemies[1], 'slow')
  const copy = restoreRun(save(run))
  for (const world of [run, copy]) {
    const hits = []
    for (const { target, multiplier } of world.combat.branches({ x: 0, z: 0 }, 1)) {
      const e = target.row
      hits.push(world.combat.strike(e, 11 * multiplier, 'chain', world.hero))
      e.x += 0.1
    }
    assert.deepEqual(hits, [11, 22, 11])
    assert.deepEqual(
      world.enemies.map((e) => [e.hp, e.hit]),
      [
        [69, 1],
        [58, 1],
        [69, 1],
        [80, 0],
      ],
    )
  }
  assert.deepEqual(save(run), save(copy))
  run.stats.run.dispose()
  copy.stats.run.dispose()
})
