// Run from the repository root with node --import tsx examples/spellimals/docs/contract.probe.mjs.
// The reference uses only the existing demo and public engine. Never import this file from the game.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { compileGame, records, rows as r } from 'everlight-engine/composition'
import { compilePersistence, memoryStore, persistence } from 'everlight-engine/persistence'
import { block, compileController, controller, point, space, stop } from 'everlight-engine/physics'
import { quantity } from 'everlight-engine/units'
import { battle } from '../battle.ts'
import { contact, nearest } from '../flight.ts'
import { casting } from '../grimoire.ts'
import { replay } from '../journey.ts'
import { define, prepare } from '../spell.ts'

const cases = [
  { seed: 47341, demo: [1662, 338, 439], total: 8560, mill: [809, 120, 105, 128, 0, 0], shots: 4 },
  { seed: 47342, demo: [1499, 303, 387], total: 5965, mill: [965, 120, 125, 128, 0, 0], shots: 3 },
]
function team(rows) {
  const units = rows.map(
    ([name, form, element, skill, passive, health, mana, power, pace, resist, haste], id) => ({
      id,
      name,
      skill,
      passive,
      stats: { health, mana, power, pace, resist, haste },
      spell: define(form, element),
    }),
  )
  return { units, rules: { cardOfferCount: 3, cardPickCount: 1, cardRerollCount: 0, unitCapacity: 50 } }
}
function sample(seed, layout) {
  const mill = layout === 'mill'
  const dawn = team([
    ['식빵', 'projectile', 'ice', 'meteor', 'shelter', 120, 48, 12, 42, 6, 3],
    ['곶감', 'orb', 'fire', 'spring', 'battery', 140, 50, 13, 36, 9, 2],
    ['인절미', 'shield', 'bolt', 'dome', 'mercy', 128, 54, 11, 39, 8, 3],
  ])
  const dusk = mill
    ? team([
        ['콩이', 'projectile', 'light', 'trap', 'shelter', 84, 38, 9, 42, 4, 2],
        ['설기', 'projectile', 'ice', 'bless', 'battery', 88, 40, 9, 40, 4, 2],
      ])
    : team([['찐빵', 'beam', 'wind', 'hasteAura', 'battery', 315, 48, 14, 36, 8, 3]])
  if (!mill) for (const u of dawn.units) u.stats.health += 4
  const f = battle(seed, 1, { dawn, dusk })
  // The demo has no authored formation input. Change only the starting pose before tick one.
  const points = [
    [-290, layout === 'B' ? -144 : 0],
    [-150, 0],
    [-290, 144],
    ...(mill
      ? [
          [186, -80],
          [186, 80],
        ]
      : [[184, 0]]),
  ]
  f.fighters.forEach((u, i) => {
    const [x, z] = points[i]
    Object.assign(u, { x, z, lane: z })
  })
  return f
}

for (const { seed, demo, total, mill, shots } of cases) {
  const url = new URL('./fixtures/demo-' + seed + '.json', import.meta.url)
  const { log } = replay(JSON.parse(await readFile(url, 'utf8')))
  const first = log.turns[0]
  assert.equal(log.seed, seed)
  assert.equal(log.turns.length, 5)
  assert.equal(first.outcome, 'dusk')
  assert.deepEqual([first.frame, ...first.damage], demo)
  assert.equal(
    log.turns.reduce((n, t) => n + t.frame, 0),
    total,
  )
  const f = sample(seed, 'mill')
  try {
    while (f.frame < 96) assert.ok(f.tick())
    assert.equal(f.missiles.length, shots)
    while (f.tick()) {}
    assert.equal(f.outcome, 'dawn')
    assert.deepEqual([f.frame, ...f.fighters.map((u) => u.hp)], mill)
    console.log({ seed, total, shots, mill })
  } finally {
    f.dispose()
  }

  // Isolate geometry. The target takes no actions. This cannot prove a raid victory or an interrupt.
  for (const layout of ['A', 'B']) {
    const scene = sample(seed, layout)
    try {
      const boss = scene.teams.dusk[0]
      boss.stun = 4000
      while (scene.frame < 240) assert.ok(scene.tick())
      const target = nearest(boss, scene.teams.dawn, (u) => u.hp > 0)
      assert.equal(target.animal.name, '곶감')
      const start = { x: boss.x, y: 38, z: boss.z }
      const angle = Math.atan2(target.z - start.z, target.x - start.x)
      const end = { x: start.x + Math.cos(angle) * 1050, y: 38, z: start.z + Math.sin(angle) * 1050 }
      while (scene.frame < 360) assert.ok(scene.tick())
      const hits = scene.teams.dawn.filter((u) =>
        Number.isFinite(contact(start, end, u, u.radius + 12, 90)),
      )
      assert.deepEqual(
        hits.map((u) => u.animal.name),
        layout === 'A' ? ['식빵', '곶감'] : ['곶감'],
      )
      console.log({ seed, layout, geometryOnly: hits.map((u) => u.animal.name) })
    } finally {
      scene.dispose()
    }
  }
}

const root = define('projectile', 'ice')
const split = [
  ...root,
  {
    ...define('projectile', 'bolt')[0],
    via: {
      card: 'split',
      round: 0,
      op: 'branch',
      parent: 0,
      when: 'hit',
      form: 'projectile',
      count: 3,
      ratio: 0.37,
    },
  },
]
const echo = [
  { ...root[0], wraps: [{ card: 'echo', round: 0, op: 'wrap', delay: 18, spread: 0, ratio: 0.65 }] },
  split[1],
]
const pierce = [
  { ...echo[0], parts: [{ card: 'pierce', round: 0, kind: 'pierce', value: 3 }] },
  split[1],
]
for (const [spell, wind, mana] of [
  [root, 40, 8],
  [split, 43, 9],
  [echo, 46, 9],
  [pierce, 50, 10],
]) {
  const p = casting({ spell, skill: 'meteor', passive: 'shelter', stats: { haste: 3 } })
  assert.deepEqual([p.wind, p.mana, p.rest], [wind, mana, 114])
}
const [ice, bolt] = prepare(pierce, 13)
assert.deepEqual(
  [ice.children.hit, ice.pierce, ice.volleys.map((v) => v.delay), bolt.elements, bolt.volleys.length],
  [[1], 3, [0, 18], ['bolt'], 3],
)

const farm = space('Farm', 'm')
const at = (x, z) => point(farm, x, z)
const leader = compileController(
  controller(
    'Leader',
    farm,
    quantity('m', 0.35),
    stop(),
    block('Fence', at(0, -2), at(0, 2)),
    block('Mill', at(8.2, -0.7), at(8.2, 0.7)),
  ),
)
assert.ok(Math.abs(leader.move(at(-3, 0), at(3, 0)).value.position.x + 0.35) < 1e-8)
for (const z of [-3, 3]) {
  let pos = at(-8, 0)
  for (const p of [at(-3, 0), at(-2, z), at(3, z), at(6, 0), at(7.4, 0)]) {
    pos = leader.move(pos, p).value.position
    assert.deepEqual([pos.x, pos.z], [p.x, p.z])
  }
}
console.log('casting and two unobstructed paths OK')

// A minimal report-only partition, with a fixed plan and per-slot run state.
const book = r.rules(
  records(
    'Travel',
    1,
    z.strictObject({
      trip: z.string(),
      step: z.string(),
      xp: z.int(),
      silver: z.int(),
      learned: z.array(z.string()),
      receipts: z.array(z.strictObject({ quest: z.string(), request: z.string() })),
    }),
  ),
)
const before = { trip: 'T', step: 'report', xp: 0, silver: 0, learned: [], receipts: [] }
const plan = compileGame(
  book.declare(before, {
    data: {},
    views: {},
    guards: {
      report: r.all(
        r.eq(r.read('state.step'), 'report'),
        r.eq(r.read('input.trip'), r.read('state.trip')),
      ),
    },
    commands: {
      report: [
        r.insert('receipts', r.fields({ quest: 'Q01', request: r.read('input.request') })),
        r.set('xp', r.op('add', r.read('state.xp'), 100)),
        r.set('silver', r.op('add', r.read('state.silver'), 20)),
        r.set('learned', r.op('array', 'counter')),
        r.set('step', 'reported'),
      ],
    },
  }),
  { processors: [book] },
)
const after = {
  trip: 'T',
  step: 'reported',
  xp: 100,
  silver: 20,
  learned: ['counter'],
  receipts: [{ quest: 'Q01', request: 'one' }],
}
for (const fault of ['none', 'before', 'after']) {
  const base = memoryStore()
  const schema = persistence('SpellimalsRPG', 1)
  const normal = compilePersistence(schema, base)
  const writer =
    fault === 'none'
      ? normal
      : compilePersistence(schema, {
          read: base.read,
          async write(...args) {
            if (fault === 'after') await base.write(...args)
            throw Error('lost')
          },
        })
  const live = plan.create()
  const candidate = plan.restore(live.snapshot())
  let restored
  try {
    assert.deepEqual(await normal.save('A', live, 0), { ok: true, value: 1 })
    const report = (run, trip) => run.processor(book).command('report', { trip, request: 'one' })
    assert.equal(report(candidate, 'old'), false)
    assert.equal(report(candidate, 'T'), true)
    assert.equal(report(candidate, 'T'), false)
    const result = await writer.save('A', candidate, 1)
    if (fault === 'none') assert.deepEqual(result, { ok: true, value: 2 })
    else assert.equal(result.error.code, 'save.write')
    assert.deepEqual(live.processor(book).state, before)
    if (fault !== 'before') assert.equal((await normal.save('A', live, 1)).error.code, 'save.conflict')
    const loaded = await normal.resume('A', plan)
    restored = loaded.value.run
    assert.equal(loaded.value.revision, fault === 'before' ? 1 : 2)
    assert.deepEqual(restored.processor(book).state, fault === 'before' ? before : after)
    if (fault !== 'before') assert.equal(report(restored, 'T'), false)
    assert.deepEqual(await normal.find('B'), { ok: true, value: null })
    console.log(fault, loaded.value.revision, restored.processor(book).state)
  } finally {
    for (const run of [live, candidate, restored]) run?.dispose()
  }
}
