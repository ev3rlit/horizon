import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { compileGame, game, records, rows as r } from '../packages/engine/src/composition/index.js'
import {
  axis,
  compileSurface,
  lattice,
  readSurface,
  sampleField,
  scalarField,
  space,
  surface,
  surfacePort,
} from '../packages/engine/src/field/index.js'
import {
  AbilityRuntime,
  attributeSet,
  gameplay,
  gameplayPorts,
  readAttribute,
  spells as s,
} from '../packages/engine/src/gameplay/index.js'
import {
  compileModel,
  cone,
  cylinder,
  instancesFrom,
  jitteredGrid,
  model,
  rotate,
  translate,
  type Area,
  type Placement,
} from '../packages/engine/src/modeling/index.js'
import {
  collection as c,
  compare,
  compile,
  execute,
  field,
  fields,
  inputs,
  list,
  logic,
  lookup,
  math,
  type Operation,
} from '../packages/engine/src/operation/index.js'
import { quantity } from '../packages/engine/src/units/index.js'
import { problem, value } from './support/operation.js'

test('party health follows ability modifiers, expiry and restored worlds through the existing runtime', () => {
  const api = AbilityRuntime.processor()
  const bless = s.effect('Bless', s.change('MaxHealth', 5), s.duration(s.seconds(2)))
  const wound = s.effect('Wound', s.change('Health', -10))
  const attributes = attributeSet(
    'Body',
    { id: 'MaxHealth', base: 20, min: 1 },
    { id: 'Health', base: 10, min: 0 },
  )
  const content = gameplay(
    s.install(
      {
        definitions: [attributes],
        actors: ['Ada', 'Bo', 'Cy'].map((id) => ({ id, attributes: ['Body'], grants: [] })),
      },
      bless,
      wound,
    ),
  )
  const world = compileGame(game(content), { processors: [api] })
  const schemas = { party: z.array(z.string()) }
  const { party } = inputs(schemas)
  const health = (actor: Operation<string>) => readAttribute(actor, 'Health')
  const living = c.filter(party, (actor) => compare.above(health(actor), 0))
  const report = fields({
    health: c.sum(living, health),
    living: c.count(living),
    bonus: c.map(party, (actor) =>
      math.subtract(readAttribute(actor, 'MaxHealth'), readAttribute(actor, 'MaxHealth', 'base')),
    ),
  })
  const plan = value(compile(report, { inputs: schemas, ports: gameplayPorts(api) }))
  assert.deepEqual(plan.explain().incremental.party, {
    eligible: false,
    reason: 'Reads attribute from the host',
  })
  const names = ['Ada', 'Bo', 'Cy']
  const open = (run: ReturnType<typeof world.create>) =>
    value(plan.open({ inputs: { party: names }, processor: (key) => run.processor(key) }))
  const run = world.create(),
    other = world.create()
  const here = open(run),
    there = open(other)
  const idle = { health: 30, living: 3, bonus: [0, 0, 0] }
  assert.deepEqual([here.read(), there.read()], [idle, idle])

  const actor = (id: string) => run.processor(api).actor(id)!
  assert.equal(actor('Ada').apply('Bless').status, 'Succeeded')
  assert.equal(actor('Bo').apply('Wound').status, 'Succeeded')
  const direct = () => names.map((id) => actor(id).read('MaxHealth') - actor(id).readBase('MaxHealth'))
  assert.deepEqual(value(here.refresh()), { health: 20, living: 2, bonus: [5, 0, 0] })
  assert.deepEqual(here.read().bonus, direct())
  const saved = run.snapshot()
  run.advanceTo(3)
  assert.deepEqual(value(here.refresh()), { health: 20, living: 2, bonus: [0, 0, 0] })
  assert.deepEqual(here.read().bonus, direct())
  assert.deepEqual(value(there.refresh()), idle)
  const restored = open(world.restore(saved))
  assert.deepEqual(restored.read().bonus, [5, 0, 0])
  // A missing attribute is a failure, never a zero.
  const absent = value(compile(readAttribute('Ada', 'Shield'), { ports: gameplayPorts(api) }))
  assert.equal(execute(absent, { processor: (key) => run.processor(key) }).ok, false)
  assert.equal(problem(execute(absent, {})).message, 'This context provides no processors')
  run.dispose()
  assert.equal(here.refresh().ok, false)
  assert.deepEqual(value(there.refresh()), idle)
})

test('one plan follows the record tables of two worlds and ends with each of them', () => {
  const unit = z.object({ id: z.number(), power: z.number() })
  const book = r.rules(records('Defense', 1, z.object({ units: z.array(unit) })))
  const world = compileGame(
    book.declare(
      { units: [{ id: 1, power: 10 }] },
      {
        data: {},
        views: {},
        commands: {
          add: [r.insert('units', r.fields({ id: r.read('input'), power: 4 }))],
          fail: [
            r.patch('units', r.get(r.read('state.units'), 0), { power: 99 }),
            r.insert('units', r.fields({ id: 1, power: 0 })),
          ],
        },
      },
    ),
    { processors: [book] },
  )
  const schemas = { units: z.array(unit) }
  const plan = value(compile(c.sum(inputs(schemas).units, field('power')), { inputs: schemas }))
  const start = () => {
    const run = world.create(),
      session = run.processor(book)
    const total = value(plan.open({ inputs: { units: session.track('units') } }))
    const heard: number[] = []
    total.subscribe((now) => heard.push(now))
    return { run, session, total, heard }
  }
  const a = start(),
    b = start()
  a.session.command('add', 2)
  assert.throws(() => a.session.command('fail'), /Duplicate/)
  assert.deepEqual([a.total.read(), a.heard], [14, [14]])
  assert.deepEqual([b.total.read(), b.heard, b.total.statistics().scanned], [10, [], 1])
  a.run.dispose()
  assert.throws(() => a.total.read(), /ended/)
  b.session.command('add', 5)
  assert.deepEqual([b.total.read(), a.heard, b.heard], [14, [14], [14]])
  b.run.dispose()
})

const ground = space('Ground', 'm')
const axes = lattice(ground, axis(-64, 64, 33), axis(-64, 64, 33))
const grid = Array.from({ length: 33 * 33 }, (_, n) => [(n % 33) * 4 - 64, Math.floor(n / 33) * 4 - 64])
const hills = scalarField(
  axes,
  'm',
  grid.map(([x, z]) => 6 * Math.sin(x / 9) + 5 * Math.cos(z / 13)),
)
const habitat = scalarField(
  axes,
  'ratio',
  grid.map(([x, z]) => 0.5 + 0.5 * Math.sin((x + z) / 17)),
)
const terrain = compileSurface(surface(hills, quantity('m', 2)))

test('a forest has the same trees, places and heights however the world is divided', () => {
  const schemas = {
    area: z.object({ minX: z.number(), minZ: z.number(), maxX: z.number(), maxZ: z.number() }),
    water: z.number(),
  }
  const { area, water } = inputs(schemas)
  const candidates = c.map(jitteredGrid(area, { spacing: 6, seed: 73 }), (site) => {
    const point = readSurface('ground', lookup(site, 'x'), lookup(site, 'z'))
    return fields({
      id: lookup(site, 'id'),
      position: lookup(point, 'position'),
      normal: lookup(point, 'normal'),
      rotation: list(
        0,
        math.multiply(math.keyedRandom(lookup(site, 'i'), lookup(site, 'j'), 5), 6.283185307179586),
        0,
      ),
    })
  })
  const sites = c.filter(candidates, (site) => {
    const position = lookup(site, 'position')
    return logic.and(
      compare.above(lookup(position, '1'), water),
      compare.atLeast(lookup(lookup(site, 'normal'), '1'), 0.8),
      compare.atLeast(
        sampleField(habitat, { space: ground, x: lookup(position, '0'), z: lookup(position, '2') }),
        0.6,
      ),
    )
  })
  const forest = fields({
    sites,
    trees: c.count(sites),
    height: c.avg(sites, (site) => lookup(lookup(site, 'position'), '1')),
  })
  const plan = value(compile(forest, { inputs: schemas, ports: { ground: surfacePort(terrain) } }))
  assert.equal(plan.explain().optimizations.shared.shared1.length, 3)
  const run = (minX: number, minZ: number, maxX: number, maxZ: number, water = 0.5) =>
    value(execute(plan, { inputs: { area: { minX, minZ, maxX, maxZ } satisfies Area, water } }))
  const whole = run(-60, -60, 60, 60)
  assert.ok(whole.trees > 40, String(whole.trees))
  // Edges that meet cell borders, edges that cut cells, and uneven tiles.
  for (const cuts of [
    [-60, 0, 60],
    [-60, -31.7, -6, 6, 13.25, 60],
    [-60, -59.999, 59, 60],
  ]) {
    const tiles = cuts
      .slice(1)
      .flatMap((maxX, i) => cuts.slice(1).map((maxZ, j) => run(cuts[i], cuts[j], maxX, maxZ)))
    const joined = tiles.flatMap((tile) => tile.sites)
    const byId = (list: typeof joined) => new Map(list.map((site) => [site.id, site]))
    assert.equal(joined.length, whole.trees)
    assert.deepEqual([...byId(joined)].sort(), [...byId(whole.sites)].sort())
    const total = tiles.reduce((sum, tile) => sum + (tile.height ?? 0) * tile.trees, 0)
    assert.ok(Math.abs(total / whole.trees - whole.height!) < 1e-9)
  }
  for (const { position, normal } of whole.sites) {
    const [x, y, z] = position
    const point = value(terrain.read({ space: ground, x, z }))
    assert.deepEqual([point.position[1], point.normal], [y, normal])
  }
  const flooded = run(-60, -60, 60, 60, 1e6)
  assert.deepEqual([flooded.trees, flooded.height, flooded.sites], [0, null, []])
  assert.equal(
    problem(execute(plan, { inputs: { area: { minX: 0, minZ: 0, maxX: 90, maxZ: 9 }, water: 0 } })).code,
    'field.outside',
  )

  // The same sites carry any model. One tree is one site, not one shape.
  const pine = compileModel(
    model(
      translate(0, 1, 0, cylinder({ radius: 0.12, height: 2 })),
      translate(0, 3, 0, cone({ radius: 1.2, height: 4 })),
    ),
  )
  const placed = instancesFrom(pine, whole.sites as readonly Placement[])
  assert.equal(placed.instances.length, 2 * whole.trees)
  assert.equal(new Set(placed.instances.map(({ site }) => site)).size, whole.trees)
  assert.equal(placed.shapes, pine.shapes)
  const [first] = whole.sites
  const nested = compileModel(
    model(translate(...first.position, rotate(...first.rotation, ...pine.ir.parts))),
  )
  placed.instances
    .slice(0, 2)
    .forEach(({ matrix }, i) =>
      matrix.forEach((v, k) => assert.ok(Math.abs(v - nested.instances[i].matrix[k]) < 1e-12)),
    )
})
