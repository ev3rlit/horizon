import assert from 'node:assert/strict'
import test from 'node:test'
import type { EditChoice, MemberId, Seat } from './campaign/types'
import { compileMember, initialMember, removeEdit, validateEdits } from './content/animals'
import { chapterOrder } from './content/quests'
import { springs } from './content/springs'
import { wildlife } from './content/wild'
import { barriers, distance, ground, places } from './field/model'
import {
  decideEnd,
  inRing,
  openEncounter,
  openReplay,
  validOrders,
  type Order,
  prepareSortie,
  produced,
  replayRecord,
  restoreEncounter,
  validateSortie,
  type EncounterRun,
  type Sortie,
} from './encounters'
import { casting } from './grimoire'
import { coatOf, species, speciesOf } from './species'

const lineup: Seat[] = [
  { member: 0, cell: 'BC' },
  { member: 1, cell: 'FC' },
  { member: 2, cell: 'BR' },
]
const split: EditChoice = { id: 'a', tech: 'split', parent: 'root' }
function group(seed = 47341, level = 1) {
  return {
    seed,
    trip: 'test',
    xp: (level - 1) * 100,
    learned: ['counter', 'split', 'pierce', 'stride', 'echo', 'nova', 'cleanse'],
    members: ([0, 1, 2, 3, 4, 5, 6] as const).map(initialMember),
  }
}
function round(input: Sortie, visit?: (run: EncounterRun) => void) {
  const fight = openEncounter(input)
  try {
    while (fight.tick()) visit?.(fight)
    assert.ok(fight.finished())
    return fight.record()
  } finally {
    fight.dispose()
  }
}
const trace = (run: EncounterRun) => ({
  frame: run.frame,
  events: run.events,
  hazards: run.hazards(),
  fighters: run.fighters.map((u) => [
    u.x,
    u.z,
    u.hp,
    u.release,
    u.skillReady,
    u.passiveReady,
    u.skillEnd,
    u.body.actor.read('Mana'),
    u.body.actor.read('Ward'),
    u.body.actor.read('Barrier'),
  ]),
  shots: run.missiles.map((m) => [
    m.id,
    m.x,
    m.y,
    m.z,
    m.heading,
    m.age,
    m.cast.source.animal.id,
    m.cast.node.id,
  ]),
})
for (const [seed, tick, hp, shots] of [
  [47341, 809, 105, 4],
  [47342, 965, 125, 3],
]) {
  test('Q01: exact mill result and every tick after frame 96, seed ' + seed, () => {
    const input = prepareSortie(group(seed), 'mill', lineup, 'go')
    const f = openEncounter(input),
      restored = restoreEncounter(structuredClone(input), 96)
    try {
      while (f.frame < 96) assert.ok(f.tick())
      assert.equal(f.missiles.length, shots)
      do {
        assert.deepEqual(trace(f), trace(restored))
        assert.equal(f.tick(), restored.tick())
      } while (!f.finished())
      assert.equal(f.frame, tick)
      const result = f.record()
      assert.equal(result.end, 'won')
      assert.deepEqual(
        result.units.map((u) => u.hp),
        [120, hp, 128, 0, 0],
      )
      assert.deepEqual(result, restored.record())
      assert.ok(produced(result))
      assert.ok(!produced(structuredClone(result)))
      assert.ok(Object.isFrozen(result.input.units[0].stats))
      assert.deepEqual(replayRecord(result), result)
      assert.throws(() => restoreEncounter(input, tick), /checkpoint.invalid/)
    } finally {
      f.dispose()
      restored.dispose()
    }
  })
}
test('Party validation precedes actor registration and rejects changed schedules or forged stats', () => {
  const t = group()
  t.members = t.members.slice(0, 3)
  const input = prepareSortie(t, 'R1', lineup, 'go')
  assert.throws(() => prepareSortie(t, 'R1', [], 'go'), /party.size/)
  assert.throws(
    () => prepareSortie(t, 'R1', [lineup[0], lineup[0], { member: 6, cell: 'BR' }], 'go'),
    /party.unknown/,
  )
  assert.throws(() => prepareSortie(t, 'R1', [lineup[0], lineup[0], lineup[1]], 'go'), /party.duplicate/)
  assert.throws(
    () => prepareSortie(t, 'R1', [lineup[0], lineup[1], { member: 2, cell: 'BC' }], 'go'),
    /party.cell/,
  )
  assert.throws(() => validateSortie({ ...input, content: 99, lineup: [] }), /encounter.version/)
  for (const mutate of [
    (u: Sortie) => u.actions[0].wind++,
    (u: Sortie) => (u.units[0].stats.haste = 10),
    (u: Sortie) => (u.units[2].x = Infinity),
    (u: Sortie) => (u.units[0].coat = 5),
    (u: Sortie) => (u.goal = { kind: 'calm', targets: [] }),
  ]) {
    const copy = structuredClone(input)
    mutate(copy)
    assert.throws(() => openEncounter(copy), /encounter.invalid/)
  }
})
test('Local IDs and actor keys stay distinct in rematches, despite identical names and species shared across sides', () => {
  for (const ids of [
    [0, 1, 3],
    [5, 3, 0],
  ] as MemberId[][]) {
    const t = group(47341, 3)
    t.members.forEach((m) => (m.name = '찐빵'))
    const seats = lineup.map((s, i) => ({ ...s, member: ids[i] }))
    const input = prepareSortie(t, 'R1', seats, 'rematch', 'rematch')
    t.members[0].name = '바뀐 이름'
    const fight = openEncounter(input)
    try {
      assert.deepEqual(
        fight.teams.dawn.map((f) => f.animal.id),
        [0, 1, 2],
      )
      assert.equal(input.units[3].member, 3)
      assert.equal(input.quest, null)
      for (const [i, u] of fight.fighters.entries()) {
        const expected = initialMember(ids[i] ?? 3)
        assert.equal(speciesOf(u.animal, u.side), expected.species)
        assert.equal(coatOf(u.animal, u.side), expected.coat)
        assert.equal(fight.actorKey(u.body.actor.id), i < 3 ? 'ally/' + ids[i] : 'foe/R1')
        assert.equal(u.animal.name, '찐빵')
      }
      for (let i = 0; i < 96; i++) fight.tick()
      const retreat = fight.record(true)
      assert.equal(retreat.end, 'retreat')
      assert.equal(fight.tick(), false)
      assert.deepEqual(replayRecord(retreat), retreat)
      assert.deepEqual(
        retreat.units.map((u) => u.key),
        input.units.map((u) => u.key),
      )
    } finally {
      fight.dispose()
      fight.dispose()
    }
  }
})
test('The last completed tick wins, a mutual defeat and time advantage cannot win', () => {
  assert.equal(decideEnd(1, 0, 2100, 2100), 'won')
  assert.equal(decideEnd(0, 0, 2100, 2100), 'mutual')
  assert.equal(decideEnd(0, 1, 100, 2100), 'wipe')
  assert.equal(decideEnd(1, 1, 2100, 2100), 'timeout')
  assert.equal(decideEnd(1, 1, 2099, 2100), undefined)
})
test('R1 A/B/C locks one shape, cancels at 270 or checks contact at 360, and replays across each boundary', () => {
  for (const variant of ['A', 'B', 'C']) {
    const t = group(47341, 2)
    const seats = structuredClone(lineup)
    if (variant === 'B') seats[0].cell = 'BL'
    if (variant === 'C') t.members[2].passive = 'counter'
    const input = prepareSortie(t, 'R1', seats, 'raid')
    const result = round(input, (run) => {
      if ([240, 270, 360].includes(run.frame)) {
        const again = restoreEncounter(input, run.frame - 1)
        try {
          again.tick()
          assert.deepEqual(trace(again), trace(run))
          assert.deepEqual(again.moments, run.moments)
        } finally {
          again.dispose()
        }
      }
    })
    const beam = result.moments.filter((m) => m.castId === 'R1/line/240')
    assert.equal(beam[0].frame, 240)
    assert.deepEqual(beam[0].targets, ['ally/1'])
    for (const m of beam) assert.deepEqual(m.shape, beam[0].shape)
    assert.deepEqual(
      beam.filter((m) => m.kind === 'step').map((m) => m.frame),
      [240, 252],
    )
    assert.deepEqual(
      beam.filter((m) => m.kind === 'interrupt').map((m) => m.frame),
      variant === 'C' ? [270] : [],
    )
    assert.deepEqual(
      beam.filter((m) => m.kind === 'release').map((m) => m.frame),
      variant === 'C' ? [] : [360],
    )
    if (variant === 'C') assert.equal(beam.find((m) => m.kind === 'interrupt')?.by, 'ally/2')
    const hits = beam.flatMap((m) => m.hits)
    assert.deepEqual(
      hits.map((h) => h.unit),
      variant === 'A' ? ['ally/1', 'ally/0'] : variant === 'B' ? ['ally/1'] : [],
    )
    assert.ok(hits.every((h) => h.damage + h.absorbed === 78))
    if (variant !== 'A') assert.equal(result.end, 'won')
  }
})
test('Companion growth, accessory transfer, deterministic edits and branch removal', () => {
  const bread = initialMember(0)
  for (const [level, hp, power] of [
    [3, 128, 13],
    [12, 164, 17],
  ]) {
    const m = compileMember(bread, level)
    assert.deepEqual([m.stats.health, m.stats.power], [hp, power])
  }
  assert.equal(compileMember({ ...initialMember(2), gear: 'scarf' }, 2).stats.health, 140)
  const a = initialMember(2),
    b = initialMember(3)
  a.gear = 'scarf'
  assert.deepEqual(
    [a, b].map((m) => compileMember(m, 3).stats.health),
    [144, 132],
  )
  a.gear = null
  b.gear = 'scarf'
  assert.deepEqual(
    [a, b].map((m) => compileMember(m, 3).stats.health),
    [136, 140],
  )
  const pierce: EditChoice = { id: 'c', tech: 'pierce', parent: 'root' }
  const edits: EditChoice[] = [split, { id: 'b', tech: 'echo', parent: 'root' }, pierce]
  const variants = [
    [40, 8],
    [43, 9],
    [46, 9],
    [50, 10],
  ]
  for (const [i, [wind, mana]] of variants.entries()) {
    const m = compileMember({ ...bread, edits: edits.slice(0, i) }, 9)
    const p = casting(m)
    assert.deepEqual([p.wind, p.mana, p.rest], [wind, mana, 114])
  }
  const child: EditChoice = { id: 'd', tech: 'nova', parent: 'a' }
  assert.deepEqual(removeEdit([split, child, pierce], 'a'), [pierce])
  const validate = (edits: EditChoice[], level = 3, learned = group().learned) =>
    validateEdits({ ...bread, edits }, level, learned)
  assert.throws(() => validate([child], 1, []), /edit.locked/)
  assert.throws(() => validate([child, child]), /edit.duplicate/)
  assert.throws(() => validate([child]), /edit.parent/)
  assert.throws(() => validateEdits({ ...a, edits: [split] }, 3, ['split']), /edit.incompatible/)
  assert.throws(() => validate([split, pierce]), /edit.capacity/)
})
test('Practice uses real emission counts, including misses, and cancels a charge without mutating a draft', () => {
  const t = group(47341, 3),
    before = structuredClone(t)
  for (const layout of ['line', 'pair', 'miss', 'charge'] as const) {
    const member = layout === 'charge' ? 2 : 0
    const draft = initialMember(member)
    if (member === 0) draft.edits = [split]
    else draft.passive = 'counter'
    const input = prepareSortie(t, 'practice', [{ cell: 'FC', member }], 'practice', 'practice', {
      layout,
      draft,
    })
    const result = round(input)
    assert.equal(result.frame, 900)
    assert.equal(result.end, 'practice')
    if (layout === 'charge')
      assert.ok(result.moments.some((m) => m.frame === 150 && m.kind === 'interrupt'))
    else
      assert.equal(
        result.moments.filter(
          (m) => m.kind === 'cast' && m.frame < 200 && m.node === 1 && m.element === 'bolt',
        ).length,
        layout === 'miss' ? 0 : 3,
      )
  }
  assert.deepEqual(t, before)
})
test('R2 through R5 have distinct goals and schedules, with a playable party at entry levels', () => {
  for (const [i, encounter] of (['R2', 'R3', 'R4', 'R5'] as const).entries()) {
    const t = group(47341, 4 + 2 * i)
    t.members[0].edits = t.members[1].edits = [split]
    t.members[2].passive = 'counter'
    const input = prepareSortie(t, encounter, lineup, 'raid')
    assert.equal(input.goal.kind === 'calm' && input.goal.targets.length, i === 0 ? 3 : 1)
    const result = round(input)
    assert.equal(result.end, 'won')
    assert.ok(result.units.filter((u) => u.side === 'dusk').every((u) => u.hp === 0))
    if (encounter === 'R3')
      assert.ok(
        result.moments.some((m) => m.frame === 348 && m.actor === 'foe/shadow' && m.kind === 'release'),
      )
    if (encounter === 'R5') assert.ok(!result.moments.some((m) => m.castId.endsWith('/echo')))
  }
  const ring = { kind: 'ring', center: { x: 0, y: 0, z: 0 }, radius: 48 } as const
  assert.equal(inRing({ x: 48, z: 0 }, ring), true)
  assert.equal(inRing({ x: 48.001, z: 0 }, ring), false)
  const r = round(prepareSortie(group(47341, 10), 'R5', lineup, 'none'), (f) => {
    if (f.frame === 1170)
      assert.deepEqual(
        f.hazards().map((h) => h.kind),
        ['line', 'echo'],
      )
  })
  assert.deepEqual(
    r.moments.filter((m) => m.castId.endsWith('/echo') && m.kind === 'release').map((m) => m.frame),
    [1260],
  )
})

test('Playback rejects unknown input versions, injected fields, fabricated spells and changed verdicts', () => {
  const input = prepareSortie(group(47341, 3), 'mill', lineup, 'trial')
  const result = round(input)
  for (const changed of [{ v: 2 as 1 }, { rules: 2 }, { content: 2 }])
    assert.throws(
      () => replayRecord({ ...result, input: { ...input, ...changed } }),
      /encounter.version/,
    )
  const extra = { ...input, won: true }
  assert.throws(() => openEncounter(extra), /encounter.invalid/)
  const altered = structuredClone(input)
  altered.units[0].spell[0].parts.push({ kind: 'add', value: 99, card: 'pierce', round: 0 })
  assert.throws(() => openEncounter(altered), /encounter.invalid/)
  assert.throws(() => replayRecord({ ...result, end: 'timeout' }), /result.invalid/)
  assert.throws(() => replayRecord({ ...result, frame: result.frame - 1 }), /result.invalid/)
})
test('An interrupted charge is not attributed to a fallen counter user or to a different charge', () => {
  const t = group(47341, 2)
  t.members[2].passive = 'counter'
  const input = prepareSortie(t, 'R1', lineup, 'charge')
  for (const which of ['fallen', 'changed']) {
    const run = restoreEncounter(input, 269)
    try {
      if (which === 'fallen') {
        const owner = run.teams.dawn[2]
        owner.body.life(0)
        owner.hp = 0
      } else run.teams.dusk[0].started++
      run.tick()
      assert.ok(!run.moments.some((m) => m.kind === 'interrupt'))
    } finally {
      run.dispose()
    }
  }
})
test('The R2 leader alone does not end the fight, R3 shadow repeats require its survival', () => {
  const raid = openEncounter(prepareSortie(group(47341, 4), 'R2', lineup, 'guards'))
  const tree = restoreEncounter(prepareSortie(group(47341, 6), 'R3', lineup, 'shadow'), 259)
  const down = (unit: EncounterRun['fighters'][number]) => {
    unit.body.life(0)
    unit.hp = 0
  }
  try {
    down(raid.teams.dusk[0])
    down(raid.teams.dusk[1])
    raid.tick()
    assert.equal(raid.finished(), false)
    down(raid.teams.dusk[2])
    raid.tick()
    assert.equal(raid.record().end, 'won')
    down(tree.teams.dusk[1])
    while (tree.frame < 348) assert.ok(tree.tick())
    assert.equal(tree.finished(), false)
    assert.ok(!tree.moments.some((m) => m.kind === 'release' && m.actor === 'foe/shadow'))
    down(tree.teams.dusk[0])
    tree.tick()
    assert.equal(tree.record().end, 'won')
  } finally {
    raid.dispose()
    tree.dispose()
  }
})
test('R3 curse and R5 echo both use cleanse and its shared cooldown', () => {
  const t = group(47341, 10)
  t.members[1].passive = 'cleanse'
  const curse = restoreEncounter(prepareSortie(t, 'R3', lineup, 'curse'), 258)
  const echo = restoreEncounter(prepareSortie(t, 'R5', lineup, 'echo'), 1260)
  try {
    assert.equal(curse.teams.dawn[1].cursed, 0)
    while (curse.frame < 348) assert.ok(curse.tick())
    assert.equal(curse.teams.dawn[1].cursed, 708)
    assert.equal(echo.teams.dawn[1].silence, 0)
    assert.equal(echo.teams.dawn[0].silence, 1292)
  } finally {
    curse.dispose()
    echo.dispose()
  }
})

test('R2–R5 cannot award a win with no surviving companion and a live target', () => {
  for (const [i, encounter] of (['R2', 'R3', 'R4', 'R5'] as const).entries()) {
    const input = prepareSortie(group(47341, 4 + 2 * i), encounter, lineup, 'last-stand')
    const run = openEncounter(input)
    try {
      assert.ok(run.tick())
      for (const ally of run.teams.dawn) {
        ally.body.life(0)
        ally.hp = 0
      }
      run.tick()
      assert.ok(run.teams.dusk.some((u) => u.hp > 0))
      assert.equal(run.record().end, 'wipe', encounter)
    } finally {
      run.dispose()
    }
  }
})

test('A precisely timed guard absorbs 30 of the first ray for each ally. Strike instead shortens the encounter', () => {
  const input = prepareSortie(group(47341, 2), 'R1', lineup, 'timing')
  const attempt = (tactic?: Order['tactic']) =>
    round(input, (r) => {
      if (tactic && r.frame === 359) {
        assert.ok(r.order(tactic))
        assert.equal(r.order('strike'), false)
        assert.deepEqual(r.orders(), [])
      }
    })
  const auto = attempt(),
    guarded = attempt('guard'),
    assisted = attempt('strike')
  assert.ok(!Object.hasOwn(auto, 'orders'))
  assert.deepEqual([auto.end, auto.frame], ['won', 1236])
  const ray = (result: typeof auto) =>
    result.moments
      .filter((m) => m.kind === 'hit' && m.castId === 'R1/line/240')
      .flatMap((m) => m.hits.map((h) => h.damage))
  assert.deepEqual(ray(auto), [49, 47])
  assert.deepEqual(ray(guarded), [19, 17])
  assert.deepEqual(ray(assisted), [49, 47])
  assert.equal(assisted.frame, 1112)
  const support = assisted.moments.find((m) => m.kind === 'order')
  assert.equal(support?.hits[0].unit, 'foe/R1')
  assert.equal(support?.hits[0].damage, 32)
  assert.deepEqual(guarded.orders, [{ frame: 360, tactic: 'guard' }])
  for (const report of [auto, guarded, assisted]) assert.deepEqual(replayRecord(report), report)
})

test('The shared cooldown and unspent guard survive a checkpoint, with every tick matching and replay inputs locked', () => {
  const input = prepareSortie(group(47341, 2), 'R1', lineup, 'resume')
  const f = openEncounter(input)
  try {
    while (f.frame < 305) f.tick()
    assert.ok(f.order('guard'))
    f.tick()
    assert.equal(f.cooldown(), 299)
    assert.deepEqual(f.orders(), [{ frame: 306, tactic: 'guard' }])
    const copy = restoreEncounter(input, 306, undefined, structuredClone(f.orders()))
    try {
      do {
        assert.equal(f.cooldown(), copy.cooldown())
        assert.deepEqual(trace(f), trace(copy))
        if (f.frame === 604) {
          assert.equal(f.order('strike'), false)
          assert.equal(copy.order('strike'), false)
        }
        if (f.frame === 605) {
          assert.equal(f.order('strike'), true)
          assert.equal(copy.order('strike'), true)
        }
        assert.equal(f.tick(), copy.tick())
      } while (!f.finished())
      const record = f.record()
      assert.equal(f.order('guard'), false)
      assert.deepEqual(record.orders, [
        { frame: 306, tactic: 'guard' },
        { frame: 606, tactic: 'strike' },
      ])
      assert.deepEqual(copy.record(), record)
      assert.deepEqual(replayRecord(record), record)
      const watch = openReplay(record)
      try {
        do {
          assert.equal(watch.order('guard'), false)
        } while (watch.tick())
        assert.deepEqual(watch.record(), record)
        assert.ok(!produced(watch.record()))
      } finally {
        watch.dispose()
      }
      assert.throws(() => replayRecord({ ...record, orders: [] }), /result.invalid/)
    } finally {
      copy.dispose()
    }
  } finally {
    f.dispose()
  }
})

test('Frame validation rejects forged orders, rewritten history and invalid cooldowns', () => {
  const prior: Order[] = [{ frame: 100, tactic: 'guard' }]
  const next: Order[] = [...prior, { frame: 400, tactic: 'strike' }]
  assert.ok(validOrders(undefined, 0))
  assert.ok(validOrders(next, 400, prior, 300))
  assert.equal(validOrders(undefined, 401, prior, 300), false)
  assert.equal(validOrders(next, 450, prior, 400), false)
  assert.equal(validOrders([{ frame: 100, tactic: 'strike' }], 409, prior, 250), false)
  const input = prepareSortie(group(47341, 2), 'R1', lineup, 'tamper')
  for (const orders of [
    [{ frame: 0, tactic: 'strike' }],
    [{ frame: 100.5, tactic: 'guard' }],
    [{ frame: 401, tactic: 'strike' }],
    [{ frame: 5, tactic: 'unknown' }],
    [{ frame: 5, tactic: 'strike', damage: 300 }],
    [...prior, ...prior],
    [...prior, { frame: 399, tactic: 'strike' }],
  ] as Order[][]) {
    assert.equal(validOrders(orders, 400), false)
    assert.throws(() => restoreEncounter(input, 400, undefined, orders), /checkpoint.invalid/)
  }
})

test('Practice on day one uses temporary barriers, keeps unrelated protection, and discards uncommitted orders', () => {
  const fresh = { ...group(), learned: [] }
  const input = prepareSortie(fresh, 'practice', [{ cell: 'FC', member: 0 }], 'practice', 'practice', {
    layout: 'line',
  })
  const f = openEncounter(input)
  try {
    const ally = f.teams.dawn[0]
    ally.body.guard(7)
    assert.ok(f.order('guard'))
    f.tick()
    assert.equal(ally.body.actor.read('Barrier'), 37)
    while (f.frame < 120) f.tick()
    assert.equal(ally.body.actor.read('Barrier'), 37)
    f.tick()
    assert.equal(ally.body.actor.read('Barrier'), 7)
    while (f.frame < 300) f.tick()
    assert.ok(f.order('strike'))
    const stopped = f.record(true)
    assert.equal(stopped.end, 'practice')
    assert.deepEqual(stopped.orders, [{ frame: 1, tactic: 'guard' }])
    assert.equal(f.tick(), false)
  } finally {
    f.dispose()
  }
  assert.equal(f.order('guard'), false)
})

test('Grassland can be first. A riverside-first raid is winnable through positioning and support, or a learned exploration passive', () => {
  for (const seed of [47341, 47342]) {
    const fresh = {
      ...group(seed),
      learned: [],
      members: [initialMember(0), initialMember(1), initialMember(2)],
    }
    assert.equal(round(prepareSortie(fresh, 'R1', lineup, 'first')).end, 'won')
    const river = { ...fresh, xp: 100, learned: ['pierce'] }
    const fire = (r: EncounterRun) => {
      if (r.frame % 320 === 45) assert.ok(r.order('strike'))
    }
    const wide = structuredClone(lineup)
    wide[0].cell = 'BL'
    assert.equal(round(prepareSortie(river, 'R2', wide, 'second'), fire).end, 'won')
    river.members[0].passive = 'reflect'
    assert.throws(() => prepareSortie(river, 'R2', lineup, 'locked'), /edit.locked/)
    river.learned.push('reflect')
    assert.equal(round(prepareSortie(river, 'R2', lineup, 'found'), fire).end, 'won')
    for (const passive of ['spite', 'copy'] as const) {
      river.members[0].passive = passive
      river.learned.push(passive)
      const plan = prepareSortie(river, 'R2', lineup, 'found')
      assert.equal(plan.units[0].passive, passive)
    }
  }
})

test('Every region has one reachable challenger and a unique first-win passive', () => {
  assert.deepEqual(wildlife.map((w) => w.region).sort(), Object.keys(places).sort())
  assert.equal(new Set(wildlife.map((w) => w.passive)).size, wildlife.length)
  assert.equal(new Set(wildlife.map((w) => w.species)).size, wildlife.length)
  for (const w of wildlife) {
    assert.equal(w.id, 'wild-' + w.region)
    assert.ok(species[w.species].coats[w.coat])
    assert.ok(
      !springs.some((s) => s.passive === w.passive) && !chapterOrder.some((q) => q.tech === w.passive),
    )
    assert.ok(ground(w.region).open(w))
    assert.ok(ground(w.region).route(places[w.region][0], w).length, w.id)
    for (const spot of [...places[w.region], ...springs.filter((s) => s.region === w.region)]) {
      assert.ok(distance(w, spot) >= 2.5, w.id + ' / ' + spot.id)
    }
    for (const [id, x, z, x2, z2] of barriers(w.region, false)) {
      const nearest = { x: Math.max(x, Math.min(x2, w.x)), z: Math.max(z, Math.min(z2, w.z)) }
      assert.ok(distance(w, nearest) >= 2.5, w.id + ' / ' + id)
    }
  }
})

test('Wild duels reuse the venue without quest targets, rewards or raid scripts, and replay every order', () => {
  for (const w of wildlife) {
    const travel = {
      ...group(),
      learned: [] as string[],
      members: [initialMember(0), initialMember(1), initialMember(2)],
    }
    const original = structuredClone(travel)
    const input = prepareSortie(travel, w.encounter, lineup, 'duel', 'wild')
    assert.equal(input.quest, null)
    assert.deepEqual(input.goal, { kind: 'calm', targets: ['foe/' + w.id] })
    assert.deepEqual(input.actions, [])
    const foe = input.units.at(-1)!
    assert.equal(foe.species, w.species)
    assert.equal(foe.coat, w.coat)
    assert.equal(foe.passive, w.passive)
    const auto = round(input)
    assert.equal(auto.end, 'won', w.name)
    assert.ok(auto.units.at(-1)!.damage > 0, w.name)
    const aided = round(input, (run) => {
      if (run.frame % 305 === 30) assert.ok(run.order('strike'))
    })
    assert.equal(aided.end, 'won')
    assert.ok(aided.frame < auto.frame)
    assert.deepEqual(replayRecord(aided), aided)
    assert.deepEqual(travel, original)
    const quest = prepareSortie(travel, w.encounter, lineup, 'quest')
    assert.throws(
      () => validateSortie({ ...input, purpose: 'story', quest: quest.quest }),
      /encounter.invalid/,
    )
    assert.throws(() => validateSortie({ ...quest, purpose: 'wild', quest: null }), /encounter.invalid/)
    const other = travel.members.find((m) => m.passive !== w.passive)!
    other.passive = w.passive
    assert.throws(() => prepareSortie(travel, w.encounter, lineup, 'unearned'), /edit.locked/)
    travel.learned.push(w.passive)
    const ready = prepareSortie(travel, w.encounter, lineup, 'earned')
    assert.equal(ready.units.find((u) => u.key === 'ally/' + other.id)!.passive, w.passive)
  }
})
