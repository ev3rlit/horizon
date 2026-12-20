import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { declarationReader } from 'everlight-engine/authoring'
import { map as mapResult, ok } from 'everlight-engine/result'
import { map as mapType } from 'everlight-engine/collections'
import {
  compileGame,
  compileGameResult,
  component,
  connect,
  despawn,
  disconnect,
  entity,
  game,
  ref,
  relation,
  requireLink,
  restoreGame,
  store,
  struct,
  type GamePlan,
  type Output,
  type Part,
  type Simulation,
  type StructuralChange,
  values,
} from 'everlight-engine/composition'
import { Damage, Elite, Health, Living, encounter, resource } from './character/encounter.ts'
import { definition, inventory, moveUnits, owns, stockroom, transfer } from './inventory/inventory.ts'
import { equip, equipment, exchange } from './equipment/equipment.ts'
import { advance, guild, train } from './guild/guild.ts'
import { board, fleet } from './spaceship/spaceship.ts'
import { factory, instantCycle } from './factory/factory.ts'

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8')
const expected = JSON.parse(read('character/expected.json'))
function play(plan: GamePlan) {
  const original = structuredClone(plan.ir)
  assert.equal(Object.keys(plan.ir.templates!).length + plan.ir.entities.length, 8)
  assert.deepEqual(
    plan.ir.entities.map((e) => e.id),
    ['Rowan', 'Mira', 'Gate', 'Stone'],
  )
  const events: Output[] = []
  const sim = plan.create({ onEmit: (event) => events.push(event) })
  const state = () =>
    Object.fromEntries(
      plan.ir.entities.map(({ id }) => [
        id,
        id === 'Stone'
          ? { Mass: sim.read(ref(id, 'Mass')) }
          : Object.fromEntries(
              ['current', 'maximum', 'ratio'].map((key) => [key, sim.read(ref(id, 'Health', key))]),
            ),
      ]),
    )
  assert.deepEqual(state(), expected.initial)
  const history = []
  for (const step of expected.steps) {
    const { target, amount } = step
    const before = state()
    const emitted = events.length
    const result = sim.trySend('hit', { amount }, target)
    assert.equal(result.ok ? 'accepted' : 'rejected', step.result)
    if (result.ok) {
      before[target].current = step.remaining
      before[target].ratio = step.remaining / before[target].maximum!
      assert.deepEqual(result.value, events.slice(emitted))
      assert.equal(events.length, emitted + 1)
      assert.equal(sim.read(ref(target, 'Health', 'current')), step.remaining)
    } else {
      const { code, context, path, kind } = result.error
      assert.equal(kind, 'rejection')
      assert.equal(context.committed, false)
      const reason =
        code === 'target.depleted'
          ? 'depleted'
          : code === 'input.component'
            ? 'missing ' + context.missing
            : code === 'input.field'
              ? 'invalid ' + path.at(-1)
              : code
      assert.equal(reason, step.reason)
      assert.equal(events.length, emitted)
    }
    assert.deepEqual(state(), before)
    for (const id of ['Rowan', 'Mira', 'Gate'])
      assert.equal(sim.read(ref(id, 'Health', 'regeneration')), 0)
    assert.deepEqual(plan.ir, original)
    history.push({
      target,
      amount,
      outcome: result.ok ? sim.read(ref(target, 'Health', 'current')) : result.error.code,
    })
  }
  const confirmed = events.map(({ entity, name, value }) => [entity, name, value])
  assert.deepEqual(confirmed, expected.events)
  const living = sim.select('Living')
  assert.deepEqual(living, expected.living)
  assert.deepEqual(
    living,
    sim
      .query('Health')
      .filter((id) => sim.read(ref(id, 'Health', 'current')) > 0)
      .sort(),
  )
  return { history, confirmed, living, final: state() }
}

test('A · Encounter with the same meaning in TypeScript, JSON and YAML', () => {
  const reader = declarationReader(compileGame)
  const original = structuredClone(encounter)
  const plan = compileGame(encounter)
  const trace = play(plan)
  const yaml = read('character/encounter.model.yaml')
  const json = read('character/encounter.game.json')
  for (const other of [reader.json(json), reader.yaml(yaml)]) {
    assert.deepEqual(other.ir, plan.ir)
    assert.deepEqual(play(other), trace)
  }
  assert.deepEqual(encounter, original)
  assert.equal(read('character/encounter.model.yaml'), yaml)
  assert.equal(read('character/encounter.game.json'), json)
  const elite = compileGame(game(Elite)).create()
  assert.deepEqual(elite.query('Health'), ['Elite'])
  assert.equal(elite.read(ref('Elite', 'Health', 'current')), 150)
  const Mana = component('Mana', struct(resource('Mana')))
  const changed = game(entity('Sol', Elite, Mana, values(Health, { current: 83 })), Damage, Living)
  const second = compileGame(changed).create()
  assert.equal(second.send('hit', { amount: 18 }, 'Sol')[0].value, 65)
  assert.equal(second.read(ref('Sol', 'Health', 'ratio')), 65 / 150)
  assert.equal(second.read(ref('Sol', 'Mana', 'current')), 100)
  assert.equal(second.read(ref('Sol', 'Mana', 'ratio')), 1)
  assert.deepEqual(second.select('Living'), ['Sol'])
  for (const access of ['reads', 'writes', 'emits'] as const) {
    const bad = structuredClone(encounter)
    bad.systems[0].rules[0].access![access] = []
    const result = compileGameResult(bad)
    assert.ok(!result.ok && result.error.code === 'rule.access')
  }
  console.log(
    'A',
    JSON.stringify({
      ...trace,
      second: {
        health: second.read(ref('Sol', 'Health', 'current')),
        mana: second.read(ref('Sol', 'Mana', 'current')),
      },
    }),
  )
})

const owners = (sim: Simulation, item: string) => sim.relations(item, 'inventory').map((e) => e.from)
const outgoing = (sim: Simulation, id: string, role: string) => sim.relations(id, role).map((e) => e.to)
const slots = (sim: Simulation, id: string) =>
  sim.relations(id, 'Equipped').map((e) => [e.fields!.slot, e.to])
const inspected = (sim: Simulation) => ({ snapshot: sim.snapshot(), observation: sim.inspect() })
function refused(sim: Simulation, part: Part<StructuralChange>, code: string) {
  const before = inspected(sim)
  const result = sim.edit(part)
  assert.ok(!result.ok, 'expected refusal ' + code)
  assert.equal(result.error.code, code)
  assert.deepEqual(inspected(sim), before)
  return result.error.code
}
function accepted(sim: Simulation, ...parts: Part<StructuralChange>[]) {
  const result = sim.edit(...parts)
  assert.ok(result.ok, JSON.stringify(result))
  return result.value
}
function indexCheck(sim: Simulation) {
  for (const edge of sim.graph.relations) {
    const { from, to, relation } = edge
    assert.deepEqual(
      sim.relations(from, relation),
      sim.graph.relations
        .filter((e) => e.from === from && e.relation === relation)
        .sort((a, b) => a.to.localeCompare(b.to)),
    )
    assert.deepEqual(
      sim.relations(to, relation, true),
      sim.graph.relations
        .filter((e) => e.to === to && e.relation === relation)
        .sort((a, b) => a.from.localeCompare(b.from)),
    )
  }
}

test('B · transfer, revision conflict and late failure keep the whole transaction intact', () => {
  assert.equal(definition('sword').hands, 1)
  const labels = mapType({ type: 'string' }, { type: 'string' }, { default: [], maxLength: 4 })
  const stock = inventory.types!.Stock
  assert.ok(stock.type === 'struct')
  assert.deepEqual(stock.fields.labels, labels)
  assert.deepEqual(mapResult((type: typeof labels) => type.maxLength)(ok(labels)), ok(4))
  const events: Output[] = []
  const sim = compileGame(inventory).create({ onEmit: (e) => events.push(e) })
  indexCheck(sim)
  const command = (target: string) => transfer(sim.generation, 'A', target, 'S')
  const rejected = refused(sim, command('B'), 'component.constraint')
  refused(sim, connect('C', owns('S')), 'relation.owned')
  assert.equal(events.length, 0)
  assert.deepEqual(owners(sim, 'S'), ['A'])
  assert.deepEqual(slots(sim, 'A'), [['mainHand', 'S']])
  assert.deepEqual(outgoing(sim, 'B', 'Contains'), ['T'])
  assert.deepEqual(owners(sim, 'T'), ['B'])
  assert.equal(sim.read(ref('T', 'Stock', 'quantity')), 9)
  assert.equal(sim.read(ref('B', 'Storage', 'usedSlots')), 1)
  assert.equal(sim.value(ref('S', 'Stock', 'definition')), 'sword')
  const tags = ref('S', 'Stock', 'labels')
  const traits = ref('S', 'Stock', 'modifiers')
  const enchant = [{ name: 'power', amount: 2 }]
  accepted(sim, store(tags, [['smith', 'Ari']]), store(traits, enchant))
  refused(sim, [store(tags, []), store(traits, [...enchant, ...enchant])], 'field.invalid')
  assert.deepEqual(sim.value(tags), [['smith', 'Ari']])
  assert.deepEqual(restoreGame(JSON.parse(JSON.stringify(sim.snapshot()))).value(traits), enchant)
  assert.deepEqual(compileGame(inventory).create().value(traits), [])
  accepted(sim, disconnect('B', 'Contains', 'T'))
  const toB = command('B'),
    toC = command('C')
  accepted(sim, toB)
  const stale = refused(sim, toC, 'ecs.staleRevision')
  refused(sim, toB, 'ecs.staleRevision')
  refused(sim, command('C'), 'relation.required')
  assert.deepEqual(
    events.map((e) => [e.name, e.entity]),
    [['Transferred', 'S']],
  )
  assert.deepEqual(owners(sim, 'S'), ['B'])
  refused(sim, requireLink('S', 'inventory', 'S'), 'relation.required')
  refused(sim, requireLink('S', 'inventory', 'A'), 'relation.required')
  accepted(sim, requireLink('S', 'inventory', 'B'))
  assert.deepEqual(sim.value(traits), enchant)
  assert.deepEqual(owners(sim, 'T'), [])
  assert.deepEqual(slots(sim, 'A'), [])
  assert.deepEqual(sim.relations('S', 'wearer'), [])
  assert.equal(sim.read(ref('B', 'Storage', 'remaining')), 0)
  assert.equal(sim.read(ref('A', 'Storage', 'remaining')), 1)
  assert.deepEqual(
    ['S', 'T'].map((id) => sim.read(ref(id, 'Stock', 'quantity'))),
    [1, 9],
  )
  indexCheck(sim)

  const delivered: string[] = [],
    observed: number[] = []
  const warehouse = compileGame(stockroom).create({ onEmit: (event) => delivered.push(event.name) })
  warehouse.subscribe(ref('A', 'Units'), (value) => observed.push(value))
  const balances = () => ['A', 'B'].map((id) => warehouse.read(ref(id, 'Units')))
  const overflow = refused(warehouse, moveUnits(warehouse.generation, 'A', 'B', 4), 'field.range')
  assert.deepEqual(balances(), [6, 9])
  assert.equal(warehouse.inspect().waiting, 0)
  assert.deepEqual([observed, delivered], [[], []])
  warehouse.advanceTo(1)
  assert.equal(delivered.length, 0)
  const one = moveUnits(warehouse.generation, 'A', 'B', 1)
  accepted(warehouse, one)
  refused(warehouse, one, 'ecs.staleRevision')
  assert.deepEqual(balances(), [5, 10])
  assert.deepEqual(observed, [5])
  assert.deepEqual(delivered, ['Debited'])
  warehouse.advanceTo(2)
  assert.deepEqual(delivered, ['Debited', 'Received'])
  console.log(
    'B',
    JSON.stringify({
      rejected,
      stale,
      owner: owners(sim, 'S'),
      equipment: slots(sim, 'A'),
      remaining: sim.read(ref('B', 'Storage', 'remaining')),
      events: events.map((e) => e.name),
      overflow,
      afterOne: balances(),
    }),
  )
})

test('C · catalog-compatible gear, two hands and lifetime of references', () => {
  const sim = compileGame(equipment).create()
  const rejected = refused(sim, equip('A', 'Axe', 'mainHand'), 'relation.constraint')
  refused(sim, equip('A', 'S', 'head'), 'relation.constraint')
  refused(sim, equip('A', 'Other', 'mainHand'), 'relation.constraint')
  assert.deepEqual(slots(sim, 'A'), [['offHand', 'Shield']])
  accepted(sim, exchange)
  assert.deepEqual(slots(sim, 'A'), [['mainHand', 'Axe']])
  assert.deepEqual(
    sim.relations('Axe', 'wearer').map((edge) => edge.from),
    ['A'],
  )
  assert.equal(sim.read(ref('A', 'Storage', 'usedSlots')), 3)
  assert.equal(sim.read(ref('Axe', 'Stock', 'quantity')), 1)
  refused(sim, equip('A', 'S', 'mainHand'), 'relation.unique')
  accepted(sim, despawn('Axe'))
  assert.deepEqual(slots(sim, 'A'), [])
  assert.deepEqual(sim.relations('Axe', 'wearer'), [])
  assert.equal(sim.read(ref('A', 'Storage', 'usedSlots')), 2)
  accepted(sim, equip('A', 'S', 'mainHand'))
  const duplicate = refused(sim, equip('A', 'S', 'offHand'), 'ecs.duplicate')
  assert.deepEqual(owners(sim, 'S'), ['A'])
  indexCheck(sim)
  console.log(
    'C',
    JSON.stringify({
      rejected,
      duplicate,
      afterDeletion: sim.relations('Axe', 'wearer'),
      slots: slots(sim, 'A'),
    }),
  )
})

test('D · membership, progress and inclusive distance survive a checkpoint', () => {
  const sim = compileGame(guild).create()
  const status = (run: Simulation) =>
    ['Rowan', 'Mira'].map((id) => [
      run.relations(id, 'Learned')[0].fields!.proficiency,
      run.relations(id, 'Progress')[0].fields!.stage,
    ])
  accepted(sim, train, advance)
  assert.deepEqual(status(sim), [
    [0.7, 2],
    [0, 0],
  ])
  assert.deepEqual(
    sim.relations('Sun', 'members').map((e) => e.from),
    ['Mira', 'Rowan'],
  )
  assert.equal(sim.relations('Rowan', 'Membership')[0].fields!.rank, 'member')
  assert.deepEqual(sim.select('Nearby'), ['Rowan'])
  assert.deepEqual(
    sim.rows('Nearby')[0].relations.Contains.map((e) => e.to),
    ['Blade'],
  )
  const conflict = refused(sim, connect('Rowan', relation('Membership', 'Moon')), 'relation.cardinality')
  refused(sim, connect('Rowan', relation('Learned', 'Archery')), 'ecs.duplicate')
  refused(sim, despawn('Archery'), 'relation.restrict')
  const restored = restoreGame(JSON.parse(JSON.stringify(sim.snapshot())))
  assert.deepEqual(restored.rows('Nearby'), sim.rows('Nearby'))
  assert.deepEqual(status(restored), status(sim))
  accepted(restored, despawn('Sun'))
  const after = restoreGame(JSON.parse(JSON.stringify(restored.snapshot())))
  assert.deepEqual(after.relations('Sun', 'members'), [])
  assert.deepEqual(after.select('Nearby'), [])
  for (const name of ['Rowan', 'Mira']) assert.deepEqual(after.relations(name, 'Membership'), [])
  assert.deepEqual(status(after), [
    [0.7, 2],
    [0, 0],
  ])
  indexCheck(after)
  console.log(
    'D',
    JSON.stringify({
      nearby: sim.select('Nearby'),
      conflict,
      skillsAndStages: status(after),
      members: after.relations('Sun', 'members'),
    }),
  )
})

test('E · one Damage declaration, scoped seat keys and independent crew lifetime', () => {
  const sim = compileGame(fleet).create()
  const duplicate = refused(sim, board('Bea', 'One', 0), 'relation.unique')
  refused(sim, board('Bea', 'Two', 4), 'field.invalid')
  accepted(sim, board('Bea', 'Two', 0))
  const damage = sim.send('hit', { amount: 110 }, 'One')
  assert.deepEqual(
    damage.map((event) => [event.entity, event.name, event.value]),
    [['One', 'Damaged', 0]],
  )
  assert.equal(sim.read(ref('Two', 'Health', 'current')), 100)
  assert.deepEqual(
    sim.relations('One', 'crew').map((e) => e.from),
    ['Ana'],
  )
  assert.ok(!sim.trySend('hit', { amount: 1 }, 'One').ok)
  accepted(sim, despawn('One'))
  assert.deepEqual(sim.relations('One', 'crew'), [])
  assert.deepEqual(outgoing(sim, 'Ana', 'Piloting'), [])
  assert.deepEqual(outgoing(sim, 'Bea', 'Piloting'), ['Two'])
  assert.deepEqual(sim.query('CrewMember'), ['Ana', 'Bea'])
  indexCheck(sim)
  console.log('E', JSON.stringify({ duplicate, damage, crew: sim.query('CrewMember') }))
})

test('F · a cyclic feed network is traversable, instantaneous arithmetic feedback is not', () => {
  const sim = compileGame(factory).create()
  const before = sim.select('Network')
  assert.deepEqual(before, ['A', 'B', 'C'])
  indexCheck(sim)
  accepted(sim, despawn('B'))
  assert.deepEqual(sim.select('Network'), ['A'])
  assert.deepEqual(
    sim.graph.relations.map((e) => [e.from, e.to, e.fields!.capacity]),
    [['C', 'A', 10]],
  )
  assert.deepEqual(
    sim.relations('A', 'suppliedBy').map((e) => e.from),
    ['C'],
  )
  const error = compileGameResult(instantCycle)
  assert.ok(!error.ok)
  assert.match(error.error.message!, /A\.output.*B\.output|B\.output.*A\.output/)
  console.log(
    'F',
    JSON.stringify({
      before,
      remaining: sim.graph.relations.map((e) => [e.from, e.to]),
      cycle: error.error.message,
    }),
  )
})
