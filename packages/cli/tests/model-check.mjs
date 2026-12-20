import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { verifyEncounter } from './encounter-check.mjs'
import { exampleCommands } from './example-commands.mjs'
import { itemGames } from '../examples/inventory.mjs'
import { authorStockroom } from '../examples/stockroom.mjs'
import { authorGuild } from '../examples/guild.mjs'
import { authorFleet } from '../examples/fleet.mjs'
import { authorFactory, instantCycle } from '../examples/factory.mjs'
import { transfer, moveUnits, equip, exchange } from '../examples/transactions.mjs'

// Every operation opens the committed session again. The input model is only
// used at creation. A rejected command must leave the complete file unchanged.
async function start(dir, cli, id, game) {
  const name = id + '.game.json'
  const input = JSON.stringify(game)
  const path = join(dir, name)
  const saved = join(dir, '.everlight.session.' + id + '.json')
  const scope = ['--session', id]
  await writeFile(path, input, { flag: 'wx' })
  const first = await cli(['create', 'session', id, '-f', name])
  let status = first.value
  async function change(args, body, reason) {
    const before = await readFile(saved)
    const old = status
    const reply = await cli([...args, '--expected-revision', old.revision], reason ? 1 : 0, body)
    if (reason) {
      assert.equal(reply.error.code, reason)
      assert.equal(reply.observed.applied, false)
      assert.deepEqual(await readFile(saved), before)
      return reply.error.code
    }
    assert.equal(reply.value.applied, true)
    assert.equal(reply.value.baseRevision, old.revision)
    assert.equal(reply.value.generation, old.generation + 1)
    status = reply.value
  }
  const rows = async (...args) => (await cli(['get', 'entities', ...scope, ...args])).value.items
  async function edges(owner, role) {
    const all = await rows('--include', role)
    const actual = all.find((row) => row.id === owner).relations[role]
    const adjacent = await rows('--related-to', owner, '--relation', role)
    assert.deepEqual(
      adjacent.map((row) => row.id),
      actual.map((e) => (e.from === owner ? e.to : e.from)),
    )
    return actual
  }
  return {
    get state() {
      return status.state
    },
    get revision() {
      return status.structureRevision
    },
    async despawn(name, reason) {
      const remove = (await cli(['despawn', 'entity', name])).value
      return change(['apply', 'changes', ...scope, '--stdin'], JSON.stringify(remove), reason)
    },
    edit: (ops, reason) =>
      change(['apply', 'changes', ...scope, '--stdin'], JSON.stringify([ops].flat()), reason),
    hit: (target, amount, reason) =>
      change(
        ['send', 'event', 'hit', ...scope, '--entity', target, '--value', JSON.stringify({ amount })],
        '',
        reason,
      ),
    step: (at) => change(['step', 'session', id, '--at', at]),
    rows,
    edges,
    outputs: async () =>
      (await cli(['watch', 'events', ...scope, '--filter', 'output.*'])).value.events.map(({ data }) => [
        data.entity,
        data.name,
        data.value,
      ]),
    checkpoint: async () => JSON.parse(await readFile(saved, 'utf8')).checkpoint,
    async check() {
      assert.equal(await readFile(path, 'utf8'), input)
      const reopened = (await cli(['inspect', 'session', id])).value
      for (const key of ['state', 'generation', 'structureRevision', 'revision', 'latest'])
        assert.deepEqual(reopened[key], status[key])
    },
  }
}

// The same exported placement can enter a running game. Stateful handles
// come from the installed engine and stay scoped to this session's history.
async function respawn(cli, other, engine) {
  const rowan = (await cli(['export', 'entity', 'Rowan', '-f', 'encounter.game.json'])).value
  const birth = (await cli(['spawn', 'entity', '--stdin'], 0, JSON.stringify(rowan))).value
  assert.deepEqual(birth, engine.changes(engine.spawn(rowan)))
  await other.edit(birth)
  await other.edit(birth, 'ecs.duplicate')
  const current = 'Rowan.Health.current'
  const maximum = 'Rowan.Health.maximum'
  const values = () => [other.state.values[current], other.state.values[maximum]]
  const placed = values()
  assert.deepEqual(placed, [120, 150])
  const detach = (await cli(['detach', 'component', 'Rowan.Health'])).value
  const attach = (await cli(['attach', 'component', 'Health', '--to', 'entity/Rowan'])).value
  await other.edit([...detach, ...attach])
  const defaults = values()
  assert.deepEqual(defaults, [100, 100])

  const previous = engine.restoreGame(await other.checkpoint())
  let handle
  try {
    handle = previous.handle('Rowan')
  } finally {
    previous.dispose()
  }
  const death = (await cli(['despawn', 'entity', 'Rowan'])).value
  await other.edit([...death, ...birth])
  const revived = engine.restoreGame(await other.checkpoint())
  try {
    assert.equal(revived.alive(handle), false)
    assert.equal(revived.alive(revived.handle('Rowan')), true)
    assert.deepEqual(values(), placed)
    assert.equal(revived.value(engine.ref('Sol', 'Health', 'current')), 65)
  } finally {
    revived.dispose()
  }
  return { placed, defaults, recreated: values() }
}

async function encounter(dir, cli, { engine, character }) {
  const a = await verifyEncounter(dir, cli, character.encounter)
  const { Health, Elite, Damage, Living } = character
  const sol = engine.game(
    engine.entity('Sol', Elite, engine.values(Health, { current: 83 })),
    Damage,
    Living,
  )
  const other = await start(dir, cli, 'sol', sol)
  await other.hit('Sol', 18)
  assert.deepEqual(await other.outputs(), [['Sol', 'Damaged', 65]])
  assert.deepEqual(await other.rows('--named', 'Living', '--select', 'Health.current'), [
    { id: 'Sol', values: { 'Health.current': 65 } },
  ])
  const lifecycle = await respawn(cli, other, engine)
  await other.check()
  for (const key of ['reads', 'writes', 'emits']) {
    const wrong = structuredClone(character.encounter)
    wrong.systems[0].rules[0].access[key] = []
    const failed = await cli(['validate', 'game', '--stdin'], 1, JSON.stringify(wrong))
    assert.equal(failed.error.code, 'rule.access')
  }
  const current = engine.ref('Rowan', 'Health', 'current')
  const replay = [{ at: 1, event: 'hit', entity: 'Rowan', value: { amount: 20 } }]
  const log = 'rowan-hit.json'
  await writeFile(join(dir, log), JSON.stringify(replay), { flag: 'wx' })
  const read = (
    await cli([
      'inspect',
      'component',
      'Rowan.Health.current',
      '-f',
      'encounter.game.json',
      '--replay',
      log,
      '--at',
      '1s',
    ])
  ).value
  assert.deepEqual(read.fields[0].ref, current)
  assert.deepEqual([read.fields[0].initial, read.fields[0].value], [120, 100])
  const origin = engine.compileGame(character.encounter).sourceOf(current)
  for (const key of ['definition', 'placement', 'bases', 'inputs'])
    assert.deepEqual(read.fields[0][key], origin[key])

  const selected = ['Rowan.Health.current', 'Rowan.Health.ratio', 'Mira.Health.current']
  const trials = (
    await cli(
      [
        'create',
        'trials',
        'encounter',
        '--game',
        'encounter.game.json',
        '--signals',
        JSON.stringify(selected),
        '--seeds',
        '[7,3]',
        '--stdin',
      ],
      0,
      JSON.stringify({ through: 1, samples: [0.5], inputs: replay }),
    )
  ).value
  const run = async (...options) =>
    (await cli(['run', 'trials', '--stdin', ...options], 0, JSON.stringify(trials))).value
  const samples = await run()
  assert.deepEqual(await run('--workers', '2'), samples)
  assert.deepEqual(
    samples.map((row) => row.id),
    ['encounter-7', 'encounter-3'],
  )
  for (const row of samples) {
    assert.ok(row.result.ok)
    assert.deepEqual(row.result.value.ticks, [0, 500000, 1000000])
    assert.deepEqual(row.result.value.values, {
      'Rowan.Health.current': [120, 120, 100],
      'Rowan.Health.ratio': [0.8, 0.8, 100 / 150],
      'Mira.Health.current': [150, 150, 150],
    })
  }
  const fields = [
    {
      kind: 'replicate',
      signal: current,
      authority: { kind: 'server' },
      policies: [{ kind: 'visible', peers: ['Owner'] }],
    },
    {
      kind: 'replicate',
      signal: engine.ref('Rowan', 'Health', 'maximum'),
      authority: { kind: 'server' },
      policies: [],
    },
  ]
  const network = (
    await cli(
      ['compose', 'network', '-f', 'encounter.game.json', '--with', '-'],
      0,
      JSON.stringify(fields),
    )
  ).value
  const peer = async (id) =>
    (
      await cli(
        ['replay', 'network', '--stdin', '--replay', log, '--peer', id],
        0,
        JSON.stringify(network),
      )
    ).value
  const owner = await peer('Owner')
  const viewer = await peer('Viewer')
  assert.deepEqual(owner.values, { 'Rowan.Health.current': 100, 'Rowan.Health.maximum': 150 })
  assert.deepEqual(viewer.values, { 'Rowan.Health.maximum': 150 })
  assert.doesNotMatch(JSON.stringify(viewer), /Health\.current|Health\.ratio|Damaged/)
  return {
    ...a,
    second: other.state.values['Sol.Health.current'],
    lifecycle,
    owner: owner.values,
    viewer: viewer.values,
    trials: samples.map((row) => row.id),
  }
}

async function inventory(dir, cli, { engine, inventory: m, items }) {
  const game = await (await items()).inventory()
  assert.deepEqual(game, engine.compileGame(m.inventory).ir)
  const pack = await start(dir, cli, 'inventory', game)
  const exported = (await cli(['export', 'catalog', '--session', 'inventory'])).value
  assert.deepEqual(exported, m.definitions)
  assert.deepEqual(
    (await cli(['compile', 'catalog', '--stdin'], 0, JSON.stringify(exported))).value,
    engine.catalog(m.definitions),
  )
  const run = exampleCommands(dir, cli, 'inventory')
  const send = async (to, from = 'A') => {
    const ops = await transfer(run, pack.revision, from, to, 'S')
    assert.deepEqual(ops, m.transfer(pack.revision, from, to, 'S'))
    return ops
  }
  await pack.edit(await send('B'), 'component.constraint')
  const stolen = await run(['connect', 'relation', 'Contains', '--from', 'C', '--to', 'S'])
  assert.deepEqual(stolen, [engine.connect('C', m.owns('S'))])
  await pack.edit(stolen, 'relation.owned')
  assert.deepEqual(await pack.outputs(), [])
  assert.deepEqual(
    (await pack.edges('S', 'inventory')).map((e) => e.from),
    ['A'],
  )
  assert.deepEqual(
    (await pack.edges('A', 'Equipped')).map((e) => [e.to, e.fields.slot]),
    [['S', 'mainHand']],
  )
  assert.deepEqual(
    (await pack.edges('B', 'Contains')).map((e) => e.to),
    ['T'],
  )
  const amounts = () => pack.rows('--with', 'Stock', '--select', 'Stock.definition,Stock.quantity')
  const original = [
    { id: 'S', values: { 'Stock.definition': 'sword', 'Stock.quantity': 1 } },
    { id: 'T', values: { 'Stock.definition': 'ore', 'Stock.quantity': 9 } },
  ]
  assert.deepEqual(await amounts(), original)
  const store = async (name, value) =>
    (await cli(['create', 'change', '--store', 'S.Stock.' + name, '--value', JSON.stringify(value)]))
      .value
  const labels = [['smith', 'Ari']]
  const enchant = [{ name: 'power', amount: 2 }]
  await pack.edit([...(await store('labels', labels)), ...(await store('modifiers', enchant))])
  await pack.edit(
    [...(await store('labels', [])), ...(await store('modifiers', [...enchant, ...enchant]))],
    'field.invalid',
  )
  const originalRun = engine.compileGame(game).create()
  const currentRun = engine.restoreGame(await pack.checkpoint())
  try {
    for (const [field, value] of Object.entries({ labels, modifiers: enchant })) {
      const target = engine.ref('S', 'Stock', field)
      assert.deepEqual(currentRun.value(target), value)
      assert.deepEqual(originalRun.value(target), [])
    }
  } finally {
    currentRun.dispose()
    originalRun.dispose()
  }
  const drop = await run(['disconnect', 'relation', 'Contains', '--from', 'B', '--to', 'T'])
  assert.deepEqual(drop, [engine.disconnect('B', 'Contains', 'T')])
  await pack.edit(drop)
  const toB = await send('B'),
    toC = await send('C')
  await pack.edit(toB)
  await pack.edit(toC, 'ecs.staleRevision')
  await pack.edit(toB, 'ecs.staleRevision')
  await pack.edit(await send('C'), 'relation.required')
  // The inverse endpoint of S is the current owner. An old owner or S
  // itself must not authorize a second transfer, even with a fresh revision.
  const next = await send('C', 'B')
  for (const id of ['A', 'S', 'B']) {
    const guard = (
      await cli(['create', 'change', '--require-link', 'inventory', '--from', 'S', '--to', id])
    ).value
    assert.deepEqual(guard, [engine.requireLink('S', 'inventory', id)])
    const ops = [...guard, ...next]
    if (id !== 'B') await pack.edit(ops, 'relation.required')
    else {
      const preview = (
        await cli(
          ['plan', 'changes', '--session', 'inventory', '--read-only', '--stdin'],
          0,
          JSON.stringify(ops),
        )
      ).value
      assert.equal(preview.applied, false)
      assert.equal(preview.state.values['B.Storage.remaining'], 1)
      assert.equal(preview.state.values['C.Storage.remaining'], 0)
    }
  }
  const owner = (await pack.edges('S', 'inventory')).map((e) => e.from)
  assert.deepEqual(owner, ['B'])
  assert.deepEqual(await pack.edges('T', 'inventory'), [])
  assert.deepEqual(await pack.edges('S', 'wearer'), [])
  assert.deepEqual(await pack.edges('A', 'Equipped'), [])
  assert.deepEqual(await pack.outputs(), [['S', 'Transferred', 1]])
  assert.deepEqual(await amounts(), original)
  assert.deepEqual(
    ['A', 'B'].map((id) => pack.state.values[id + '.Storage.remaining']),
    [1, 0],
  )
  const moved = (await cli(['inspect', 'entity', 'S', '--session', 'inventory'])).value.status.values
  assert.deepEqual(moved['Stock.labels'], labels)
  assert.deepEqual(moved['Stock.modifiers'], enchant)
  await pack.check()

  const warehouse = await authorStockroom(run)
  assert.deepEqual(warehouse, engine.compileGame(m.stockroom).ir)
  const bins = await start(dir, cli, 'stockroom', warehouse)
  const move = async (n) => {
    const ops = await moveUnits(run, bins.revision, 'A', 'B', n)
    assert.deepEqual(ops, m.moveUnits(bins.revision, 'A', 'B', n))
    return ops
  }
  await bins.edit(await move(4), 'field.range')
  assert.equal(bins.state.waiting, 0)
  assert.deepEqual(bins.state.values, { 'A.Units': 6, 'B.Units': 9 })
  await bins.step('1s')
  assert.deepEqual(await bins.outputs(), [])
  const one = await move(1)
  await bins.edit(one)
  await bins.edit(one, 'ecs.staleRevision')
  assert.deepEqual(bins.state.values, { 'A.Units': 5, 'B.Units': 10 })
  assert.deepEqual(await bins.outputs(), [['A', 'Debited', 1]])
  await bins.step('2s')
  assert.deepEqual(await bins.outputs(), [
    ['A', 'Debited', 1],
    ['A', 'Received', 1],
  ])
  await bins.check()
  return {
    owner,
    balances: bins.state.values,
    events: await pack.outputs(),
    receipts: await bins.outputs(),
  }
}

async function equipment(dir, cli, { engine, equipment: m, items }) {
  const game = await (await items()).equipment()
  assert.deepEqual(game, engine.compileGame(m.equipment).ir)
  const pack = await start(dir, cli, 'equipment', game)
  const run = exampleCommands(dir, cli, 'equipment')
  const wear = async (item, slot, reason) => {
    const ops = await equip(run, 'A', item, slot)
    assert.deepEqual(ops, [m.equip('A', item, slot)])
    return pack.edit(ops, reason)
  }
  const slots = async () => (await pack.edges('A', 'Equipped')).map((e) => [e.fields.slot, e.to])
  for (const [item, slot] of [
    ['Axe', 'mainHand'],
    ['S', 'head'],
    ['Other', 'mainHand'],
  ])
    await wear(item, slot, 'relation.constraint')
  assert.deepEqual(await slots(), [['offHand', 'Shield']])
  const swap = await exchange(run, 'A', 'Shield', 'Axe', 'mainHand')
  assert.deepEqual(swap, m.exchange)
  await pack.edit(swap)
  assert.deepEqual(await slots(), [['mainHand', 'Axe']])
  assert.deepEqual(
    (await pack.edges('Axe', 'wearer')).map((e) => e.from),
    ['A'],
  )
  assert.equal(pack.state.values['A.Storage.usedSlots'], 3)
  await wear('S', 'mainHand', 'relation.unique')
  await pack.despawn('Axe')
  assert.deepEqual(await slots(), [])
  assert.equal(pack.state.values['A.Storage.usedSlots'], 2)
  await wear('S', 'mainHand')
  await wear('S', 'offHand', 'ecs.duplicate')
  const remaining = await slots()
  assert.deepEqual(remaining, [['mainHand', 'S']])
  await pack.check()
  return { remaining }
}

async function guild(dir, cli, { engine, guild: m, items }) {
  const run = exampleCommands(dir, cli, 'guild')
  const game = await authorGuild(run, await items())
  assert.deepEqual(game, engine.compileGame(m.guild).ir)
  const company = await start(dir, cli, 'guild', game)
  const patch = (role, target, fields) =>
    run([
      'patch',
      'relation',
      role,
      '--from',
      'Rowan',
      '--to',
      target,
      '--fields',
      JSON.stringify(fields),
    ])
  const lessons = [
    ...(await patch('Learned', 'Archery', { proficiency: 0.7 })),
    ...(await patch('Progress', 'Trail', { stage: 2 })),
  ]
  assert.deepEqual(lessons, [m.train, m.advance])
  await company.edit(lessons)
  const status = async () =>
    (await company.rows('--with', 'Health', '--include', 'Learned,Progress,Membership')).map(
      ({ id, relations: r }) => [
        id,
        r.Learned[0].fields.proficiency,
        r.Progress[0].fields.stage,
        r.Membership[0]?.fields.rank,
      ],
    )
  assert.deepEqual(await status(), [
    ['Rowan', 0.7, 2, 'member'],
    ['Mira', 0, 0, 'member'],
  ])
  assert.deepEqual(
    (await company.edges('Sun', 'members')).map((e) => e.from),
    ['Mira', 'Rowan'],
  )
  const near = await company.rows('--named', 'Nearby')
  assert.deepEqual(
    near.map((e) => e.id),
    ['Rowan'],
  )
  assert.deepEqual(
    near[0].relations.Contains.map((e) => e.to),
    ['Blade'],
  )
  assert.equal(near[0].relations.Equipped[0].fields.slot, 'mainHand')
  const connect = (role, target) => run(['connect', 'relation', role, '--from', 'Rowan', '--to', target])
  await company.edit(await connect('Membership', 'Moon'), 'relation.cardinality')
  await company.edit(await connect('Learned', 'Archery'), 'ecs.duplicate')
  await company.despawn('Archery', 'relation.restrict')
  await company.despawn('Sun')
  assert.deepEqual(await company.rows('--named', 'Nearby'), [])
  const after = await status()
  assert.deepEqual(after, [
    ['Rowan', 0.7, 2, undefined],
    ['Mira', 0, 0, undefined],
  ])
  await company.check()
  return { near: near.map((row) => row.id), progress: after.map((row) => row.slice(0, 3)) }
}

async function spaceship(dir, cli, { engine, spaceship: m }) {
  const run = exampleCommands(dir, cli, 'fleet')
  const game = await authorFleet(run)
  assert.deepEqual(game, engine.compileGame(m.fleet).ir)
  const fleet = await start(dir, cli, 'fleet', game)
  const board = async (ship, seat, reason) => {
    const operations = await run([
      'connect',
      'relation',
      'Piloting',
      '--from',
      'Bea',
      '--to',
      ship,
      '--fields',
      JSON.stringify({ seat }),
    ])
    assert.deepEqual(operations, [m.board('Bea', ship, seat)])
    return fleet.edit(operations, reason)
  }
  await board('One', 0, 'relation.unique')
  await board('Two', 4, 'field.invalid')
  await board('Two', 0)
  await fleet.hit('One', 110)
  await fleet.hit('One', 1, 'target.depleted')
  const damage = await fleet.outputs()
  assert.deepEqual(damage, [['One', 'Damaged', 0]])
  assert.equal(fleet.state.values['Two.Health.current'], 100)
  assert.deepEqual(
    (await fleet.edges('One', 'crew')).map((e) => e.from),
    ['Ana'],
  )
  await fleet.despawn('One')
  assert.deepEqual(await fleet.edges('Ana', 'Piloting'), [])
  assert.deepEqual(
    (await fleet.edges('Bea', 'Piloting')).map((e) => e.to),
    ['Two'],
  )
  const crew = (await fleet.rows('--with', 'CrewMember')).map((r) => r.id)
  assert.deepEqual(crew, ['Ana', 'Bea'])
  await fleet.check()
  return { damage, crew }
}

async function factory(dir, cli, { engine, factory: m }) {
  const run = exampleCommands(dir, cli, 'grid')
  const game = await authorFactory(run)
  assert.deepEqual(game, engine.compileGame(m.factory).ir)
  const grid = await start(dir, cli, 'grid', game)
  const network = async () => (await grid.rows('--named', 'Network')).map((row) => row.id)
  const before = await network()
  assert.deepEqual(before, ['A', 'B', 'C'])
  await grid.despawn('B')
  const after = await network()
  assert.deepEqual(after, ['A'])
  const incoming = await grid.edges('A', 'suppliedBy')
  assert.deepEqual(
    incoming.map((e) => [e.from, e.to, e.fields.capacity]),
    [['C', 'A', 10]],
  )
  const cycle = await instantCycle(run)
  assert.deepEqual(cycle, m.instantCycle)
  const expected = engine.compileGameResult(m.instantCycle)
  assert.equal(expected.ok, false)
  const refused = await cli(['compile', 'game', '--stdin'], 1, JSON.stringify(cycle))
  assert.deepEqual(refused.error, expected.error)
  assert.match(refused.error.message, /A\.output.*B\.output|B\.output.*A\.output/)
  await grid.check()
  return { before, after, cycle: refused.error.code }
}

export async function verifyModels(dir, cli, examples) {
  const report = {}
  const failures = []
  // B, C and D reuse the same declarations but place their own entities.
  let kit
  const items = () => (kit ??= itemGames(exampleCommands(dir, cli, 'stock')))
  for (const [key, verify] of Object.entries({
    A: encounter,
    B: inventory,
    C: equipment,
    D: guild,
    E: spaceship,
    F: factory,
  })) {
    try {
      report[key] = { ok: true, ...(await verify(dir, cli, { ...examples, items })) }
    } catch (error) {
      report[key] = { ok: false, error: error.message }
      failures.push(new Error(key + ' ' + verify.name, { cause: error }))
    }
  }
  if (failures.length) throw new AggregateError(failures, JSON.stringify(report))
  return report
}
