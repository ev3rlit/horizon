import test from 'node:test'
import assert from 'node:assert/strict'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import {
  compileGame,
  component,
  entity,
  game,
  query,
  records,
  ref,
  relation,
  relationType,
  rows as a,
} from '../packages/engine/src/composition/index.js'
import { openCatalogs, rows } from '../packages/engine/src/game-data/index.js'
import { quantity } from '../packages/engine/src/units/index.js'

const input = a.read('input'),
  region = a.field('region'),
  power = a.field('power')
const attacks = [
  { region: 'West', power: 3 },
  { region: 'East', power: 2 },
  { region: 'East', power: 1 },
  { region: 'Hidden', power: 0 },
]
const living = a.where(a.op('lt', 0, power))
const threats = a.groupBy(
  { region },
  {
    count: a.count(),
    total: a.sum(power),
    smallest: a.min(power),
    largest: a.max(power),
    mean: a.avg(power),
    powers: a.distinct(power),
  },
)
const ordered = a.sortBy(a.desc('total'), a.asc('region'))
const threat = a.pipe(input, living, threats, ordered)

test('serialized views support filtering, stable ties, selection, facets and further grouping', () => {
  const ir = {
    views: { threat },
    value: a.pipe(
      a.view('threat', input),
      a.facet({
        ranking: [a.limit(2)],
        winner: [a.first()],
        total: [a.reduce(a.sum(a.field('total')))],
        tied: [a.groupBy({ score: a.field('total') }, { regions: a.distinct(region) })],
        empty: [a.limit(0), a.first()],
      }),
    ),
  }
  const east = { region: 'East', count: 2, total: 3, smallest: 1, largest: 2, mean: 1.5, powers: [2, 1] }
  const west = { region: 'West', count: 1, total: 3, smallest: 3, largest: 3, mean: 3, powers: [3] }
  const baseline = a.compileQuery(ir)
  for (const source of [
    ir,
    JSON.parse(JSON.stringify(ir)),
    parse(stringify(ir, { aliasDuplicateObjects: false })),
  ]) {
    const plan = a.compileQuery(source)
    assert.deepEqual(plan.ir, ir)
    assert.deepEqual(plan.analysis, baseline.analysis)
    assert.deepEqual(plan.read(attacks), {
      ranking: [east, west],
      winner: east,
      total: 6,
      tied: [{ score: 3, regions: ['East', 'West'] }],
      empty: null,
    })
    assert.equal(plan.statistics().scanned, 7)
  }
})

test('whole-input reductions, empty groups, first seen distinct values and ordered folds', () => {
  const metrics = {
    n: a.count(),
    sum: a.sum(power),
    avg: a.avg(power),
    min: a.min(power),
    max: a.max(power),
    regions: a.distinct(region),
    digits: a.fold(0, a.op('add', a.op('mul', a.read('acc'), 10), power)),
  }
  const total = a.compileQuery({ value: a.pipe(input, a.summarize(metrics)) })
  assert.deepEqual(total.read([]), {
    n: 0,
    sum: 0,
    avg: null,
    min: null,
    max: null,
    regions: [],
    digits: 0,
  })
  assert.deepEqual(total.read(attacks), {
    n: 4,
    sum: 6,
    avg: 1.5,
    min: 0,
    max: 3,
    regions: ['West', 'East', 'Hidden'],
    digits: 3210,
  })
  assert.deepEqual(a.compileQuery({ value: threat }).read([]), [])
  const digits = a.compileQuery({
    value: a.pipe(input, a.groupBy({ region }, { digits: metrics.digits })),
  })
  assert.deepEqual(digits.read(attacks), [
    { region: 'West', digits: 3 },
    { region: 'East', digits: 21 },
    { region: 'Hidden', digits: 0 },
  ])
})

test('composite and computed keys preserve types and delimiters, including null', () => {
  const plan = a.compileQuery({
    value: a.pipe(input, a.groupBy({ region, band: a.op('mod', power, 2) }, { n: a.count() })),
  })
  const keys = [1, '1', 'a,b', true, null, '__proto__', 'constructor']
  assert.deepEqual(
    plan.read(
      keys.flatMap((region) => [
        { region, power: 1 },
        { region, power: 3 },
      ]),
    ),
    keys.map((region) => ({ region, band: 1, n: 2 })),
  )
})

test('fused snapshot results match full execution after edits, key movement, deletion and output mutation', () => {
  const value = a.pipe(input, living, a.project({ region, power }), threats, ordered)
  const full = a.compileQuery({ value }, { fuse: false })
  const plan = a.compileQuery({ value })
  const data = structuredClone(attacks)
  function compare() {
    const result = plan.read(data) as { powers: number[] }[]
    assert.deepEqual(result, full.read(data))
    result[0]?.powers.push(900)
  }
  compare()
  data[0].power++
  compare()
  assert.equal(plan.analysis.fused, 2)
  assert.equal(full.analysis.fused, 0)
  data.splice(1, 1)
  compare()
  data[1].region = 'West'
  compare()
  data.push({ region: 'South', power: 8 })
  compare()
  data.reverse()
  compare()
  data.length = 0
  compare()
  data.push(...attacks)
  compare()
})

test('unit-carrying values keep units, reject mixing and diagnose missing paths and invalid operations', () => {
  const plan = a.compileQuery({
    value: a.pipe(input, a.summarize({ total: a.sum(power), mean: a.avg(power) })),
  })
  assert.deepEqual(plan.read([{ power: quantity('kg', 2) }, { power: quantity('kg', 4) }]), {
    total: quantity('kg', 6),
    mean: quantity('kg', 3),
  })
  for (const other of [2, '2', quantity('m', 2), quantity('g', 2)])
    assert.throws(
      () => plan.read([{ power: quantity('kg', 4) }, { power: other }]),
      /metrics.total.1.*Mixed units|metrics.total.1.*finite/,
    )
  assert.throws(() => plan.read([{}]), /metrics.total.0.*power/)
  assert.throws(
    () => plan.read([{ power: Number.MAX_VALUE }, { power: Number.MAX_VALUE }]),
    /Non-finite/,
  )
  assert.throws(() => plan.read([{ power: quantity('K', 20) }]), /absolute temperatures/)
  assert.throws(
    () => a.compileQuery({ value: a.pipe(input, a.groupBy({ region }, { region: a.count() })) }),
    /Duplicate group/,
  )
  assert.throws(() => a.compileQuery({ value: a.pipe(input, a.limit(-1)) }).read([]), /limit/)
  assert.throws(
    () =>
      a
        .compileQuery({ value: a.pipe(input, a.sortBy(a.asc('region'))) })
        .read([{ region: '1' }, { region: 1 }]),
    /Incompatible/,
  )
  assert.throws(
    () => a.compileQuery({ value: a.view('loop'), views: { loop: a.view('loop') } }),
    /Recursive/,
  )
  assert.throws(() => a.compileQuery({ value: a.op('unregistered') }), /Unknown name/)
})

test('ECS projection removes private roots and edges ahead of every branch and preserves units', () => {
  const owns = relationType('Owns', [], [])
  const mass = component('Mass', { type: 'number', unit: 'kg', default: 4 })
  const run = compileGame(
    game(
      owns,
      entity('Rowan', mass, relation(owns, 'Sword'), relation(owns, 'Bow'), relation(owns, 'Secret')),
      entity('Mira', mass),
      entity('Hidden', mass),
      entity('Bow'),
      entity('Sword'),
      entity('Secret'),
      query('Knights', ['Mass'], { include: ['Owns'] }),
    ),
  ).create()
  try {
    const snapshot = a.fromQuery(
      run,
      'Knights',
      { mass: ref('Mass') },
      (id) => !['Hidden', 'Secret'].includes(id),
    )
    const value = a.pipe(
      input,
      a.facet({
        knights: [a.reduce(a.count())],
        equipment: [
          a.flatMap(a.field('relations.Owns')),
          a.sortBy(a.asc('to')),
          a.reduce(a.distinct(a.field('to'))),
        ],
        mass: [a.reduce(a.sum(a.field('mass')))],
      }),
    )
    const result = a.derive(value)
    assert.deepEqual(result.commit(snapshot), {
      knights: 2,
      equipment: ['Bow', 'Sword'],
      mass: quantity('kg', 8),
    })
    assert.deepEqual(result.version, { tick: run.tick, revision: run.generation })
  } finally {
    run.dispose()
  }
})

test('versioned static catalogs and strict lookup share the input policy with records', () => {
  const catalog = openCatalogs({
    format: 'everlight.game-data/1',
    schemaVersion: 2,
    rows: [
      { id: 'Ore', count: 4 },
      { id: 'Gold', count: 3 },
    ],
    links: [],
    collections: { stock: { rows: [0, 1], key: ['id'], indexes: [] } },
  })
  const selection = a.fromCatalog(catalog, rows('stock'), (r) => r.id !== 'Gold')
  const signal = a.derive(
    a.pipe(
      input,
      a.reduce(a.sum(a.op('mul', a.field('count'), a.lookup(a.read('data.prices'), a.field('id'))))),
    ),
    { data: { prices: { Ore: 3 } } },
  )
  assert.equal(signal.commit(selection), 12)
  assert.equal(signal.version?.catalogVersion, 2)
})

test('derived snapshots publish once per change and isolate rejected input, subscribers and independent readers', () => {
  const value = a.valueFor(threat, { region: 'East' }, 'total', 0)
  const signal = a.derive(value),
    other = a.derive(value)
  const notices: unknown[] = []
  const stop = signal.subscribe((value, previous) => notices.push([previous, value]))
  const commit = (rows: unknown[], tick: number) => signal.commit({ rows, tick, revision: 1 })
  commit(attacks, 1)
  commit(attacks, 2)
  assert.throws(() => commit([{ region: 'East' }], 3), /power/)
  assert.equal(signal.version?.tick, 2)
  assert.equal(signal.value, 3)
  assert.equal(other.value, undefined)
  commit([], 4)
  stop()
  commit(attacks, 5)
  assert.deepEqual(notices, [
    [undefined, 3],
    [3, 0],
  ])
})

test('a rule samples a named aggregate, emits only on upward crossings and publishes settled commands', () => {
  const book = a.rules(
    records('Defense', 1, z.strictObject({ units: z.array(z.strictObject({ power: z.number() })) })),
  )
  const state = { units: [{ power: 4900 }] }
  const total = a.pipe(a.read('state.units'), a.reduce(a.sum(power)))
  const program: a.Program = {
    data: {},
    views: { power: total },
    signals: ['power'],
    guards: { update: a.op('lte', 0, input) },
    commands: {
      update: [
        a.bind('before', a.view('power')),
        a.set('units', a.op('array')),
        a.insert('units', a.fields({ power: input })),
        a.when(a.crossesAbove(a.read('before'), a.view('power'), 5000), [
          a.emit('Reinforce', a.view('power')),
        ]),
      ],
    },
  }
  const plan = compileGame(book.declare(state, program), { processors: [book] })
  const signal = ref('Defense', 'power')
  assert.ok(plan.hasSample(signal))
  assert.ok(plan.processors[0].reads.includes('Defense.units'))
  const run = plan.create()
  try {
    const api = run.processor(book),
      seen: unknown[] = []
    const stop = api.subscribe('power', (value) => seen.push(value))
    for (const n of [4900, 5100, -1, 5200, 4800, 5000, 5100])
      assert.equal(api.command('update', n), n >= 0)
    assert.deepEqual(seen, [5100, 5200, 4800, 5000, 5100])
    assert.deepEqual(api.events, [5100, 5100])
    assert.equal(run.readSample(signal), 5100)
    stop()
    api.command('update', 2)
    assert.equal(seen.length, 5)
    const second = plan.restore(run.snapshot())
    try {
      assert.equal(second.readSample(signal), 2)
    } finally {
      second.dispose()
    }
  } finally {
    run.dispose()
  }
})

test('quantity ordering requires compatible keys and converts before a second aggregate', () => {
  const values = [{ power: quantity('g', 1000) }, { power: quantity('kg', 2) }]
  assert.throws(
    () => a.compileQuery({ value: a.pipe(input, a.sortBy(a.desc(power))) }).read(values),
    /Incompatible/,
  )
  const mass = a.compileQuery({
    value: a.pipe(
      input,
      a.project({ kg: a.convert(power, 'kg') }),
      a.sortBy(a.desc('kg')),
      a.limit(1),
      a.reduce(a.sum(a.field('kg'))),
    ),
  })
  assert.deepEqual(mass.read(values), quantity('kg', 2))
  assert.ok(mass.analysis.paths.includes('row.power'))
  assert.throws(() => mass.read([{ power: quantity('s', 3) }]), /unit.conversion/)
})

test('known projections reject missing fields at link time and dynamic reads reject malformed declarations', () => {
  assert.throws(
    () => a.compileQuery({ value: a.pipe(input, a.project({ region }), threats) }),
    /Unknown projected field power/,
  )
  assert.throws(
    () => a.compileQuery({ value: a.pipe(input, threats, a.sortBy(a.desc('typo'))) }),
    /Unknown projected field typo/,
  )
  const broken = JSON.parse(JSON.stringify(threat))
  broken.from.metrics.total.kind = 'median'
  assert.equal(a.pipelineSchema.safeParse({ value: broken }).success, false)
  const cycle: unknown[] = []
  cycle.push(cycle)
  assert.throws(() => a.compileQuery({ value: threat }).read(cycle))
})

test('scheduled views publish after both halves of a tick, detach on dispose and isolate listeners', () => {
  const book = a.rules(records('Clock', 1, z.object({ units: z.array(z.number()) })))
  const program: a.Program = {
    data: {},
    views: { total: a.pipe(a.read('state.units'), a.reduce(a.sum(a.read('row')))) },
    commands: {},
    clock: {
      interval: 10,
      active: true,
      before: [a.set('units', a.op('array', 7))],
      after: [a.insert('units', a.read('tick'))],
    },
  }
  const plan = compileGame(book.declare({ units: [0] }, program), { processors: [book] })
  const run = plan.create()
  const api = run.processor(book),
    seen: unknown[] = []
  const stop = api.subscribe('total', (value) => seen.push(value))
  api.step()
  api.step()
  assert.deepEqual(seen, [17, 27])
  run.dispose()
  stop()
  assert.throws(() => api.subscribe('total', () => {}), /Inactive/)
})

test('a mid-command notice cannot expose a partially updated processor sample', () => {
  const book = a.rules(records('Town', 1, z.object({ units: z.array(z.number()) })))
  const program: a.Program = {
    data: {},
    views: { total: a.pipe(a.read('state.units'), a.reduce(a.sum(a.read('row')))) },
    signals: ['total'],
    commands: { update: [a.set('units', a.op('array')), a.emit('notice', 1), a.insert('units', 7)] },
  }
  const plan = compileGame(book.declare({ units: [0] }, program), { processors: [book] })
  const sample = ref('Town', 'total')
  let checked = false
  const run = plan.create({
    onNotice() {
      assert.throws(() => run.readSample(sample), /Unsettled/)
      checked = true
    },
  })
  try {
    run.processor(book).command('update')
    assert.ok(checked)
    assert.equal(run.readSample(sample), 7)
  } finally {
    run.dispose()
  }
})
