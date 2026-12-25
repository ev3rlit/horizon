import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  byIndex,
  byKey,
  follow,
  openCatalogs,
  querySchema,
  rows,
  bundleSchema,
  Catalog,
} from '../packages/engine/src/game-data'
import {
  compileGame,
  component,
  defineFeature,
  entity,
  game,
  ref,
} from '../packages/engine/src/composition'
import { weatherFor, weather } from '../works/weather'
import catalog from '../works/data/catalog.json' with { type: 'json' }

test('Go catalog keys, secondary indexes and inverse relations resolve the same immutable records', () => {
  const works = weather.collection('works')
  const work = byKey('works', '08-romsdalen')
  assert.equal(works.count, 11)
  assert.equal(weather.one(work), works.get('08-romsdalen'))
  assert.equal(works.tryGet('missing'), undefined)
  assert.throws(() => works.get('missing'), /Missing/)
  const front = weather.one(follow(work, 'Front'))
  assert.equal(front.id, 'ValleyOpening')
  assert.equal(front, weather.collection('fronts').get('ValleyOpening'))
  assert.ok(Object.isFrozen(front))
  const all = weather.query(byIndex('works', 'cycle', 'sunbreak'))
  assert.deepEqual([...works], all)
  assert.deepEqual(weather.query(follow(work, 'Cycle', 'Works')), all)
  assert.deepEqual(
    weather.query(follow(rows('works'), 'Cycle', 'Works', 'Cycle')),
    weather.collection('cycles').all(),
  )
  assert.deepEqual(weather.query(querySchema.parse(JSON.parse(JSON.stringify(work)))), [
    works.get('08-romsdalen'),
  ])
  assert.ok(Object.isFrozen(all))
  assert.throws(() => weather.one(rows('works')), /11/)
  assert.throws(() => weather.one(byKey('works', 'not-found')), /0/)
  assert.throws(() => weather.query(follow(work, 'Missing')), /relation/)
  assert.throws(() => weather.query(byIndex('works', 'Missing', 'x')), /index/)
  assert.throws(() => weather.query(byKey('works', 1, 2)), /scalar/)
})

test('A feature declaration can turn a selection of data rows into a reusable ECS subgame', () => {
  const weatherStation = defineFeature(
    z.object({ id: z.string(), clouds: z.number() }),
    ({ id, clouds }) => entity(id, component('cover', clouds)),
  )
  const stations = weather.expand(follow(rows('works'), 'Front'), weatherStation.declaration)
  const run = compileGame(game(stations)).create()
  assert.equal(run.query('cover').length, 11)
  assert.equal(run.read(ref('ValleyOpening', 'cover')), -0.24)
})

test('A catalog snapshot does not alias editor state. Replacing a row changes only dependent work.', () => {
  const draft = structuredClone(catalog)
  const first = openCatalogs(draft)
  draft.rows.find((row) => row.id === 'ValleyMist')!.clouds = -0.1
  const revised = openCatalogs(draft)
  assert.equal(first.collection('fronts').get('ValleyMist').clouds, 0.12)
  assert.notDeepEqual(weatherFor('00-rime', first), weatherFor('00-rime', revised))
  assert.deepEqual(weatherFor('08-romsdalen', first), weatherFor('08-romsdalen', revised))
  draft.rows.find((row) => row.id === 'sunbreak')!.clearing = '1day'
  assert.throws(() => weatherFor('00-rime', openCatalogs(draft)), /duration/)
})

test('Composite tuples keep key types, list index duplicates coalesce and nested fields can be indexed', () => {
  const bundle = {
    format: 'everlight.game-data/1',
    schemaVersion: 3,
    links: [],
    rows: [
      { id: 'a,b', tier: 1, tags: ['x', 'x', 'z'], stats: { weight: 2 } },
      { id: 'a', tier: 'b,1', tags: ['x'], stats: null },
    ],
    collections: {
      weapons: {
        key: ['id', 'tier'],
        rows: [0, 1],
        indexes: [
          { name: 'tags', each: true, fields: ['tags'] },
          { name: 'weight', unique: true, fields: ['stats.weight'] },
        ],
      },
    },
  }
  const records = openCatalogs(bundle, 3).collection('weapons')
  const first = records.get('a,b', 1)
  assert.equal(records.tryGet('a,b', '1'), undefined)
  assert.notEqual(records.get('a', 'b,1'), first)
  assert.deepEqual(records.find('tags', 'x'), [...records])
  assert.deepEqual(records.find('weight', 2), [first])
  assert.ok(Object.isFrozen(first.stats))
  assert.ok(Object.isFrozen(first.tags))
  assert.throws(() => openCatalogs(bundle, 1), /schema version/)
  const original = new Catalog([{ id: 'one', nested: { a: 1 } }])
  assert.ok(Object.isFrozen(original.get('one').nested))
  assert.throws(() => new Catalog([{ id: 'one' }, { id: 'one' }]), /Duplicate/)
})

test('The transfer boundary rejects invalid references, duplicate keys, invalid owners and extra properties', () => {
  const invalid = (edit: (doc: z.infer<typeof bundleSchema>) => void, message: RegExp) => {
    const draft = bundleSchema.parse(catalog)
    edit(draft)
    assert.throws(() => openCatalogs(draft), message)
  }
  invalid((doc) => {
    doc.collections.works.rows.push(999)
  }, /row number/)
  invalid((doc) => {
    doc.collections.works.rows.push(doc.collections.works.rows[0])
  }, /Duplicate/)
  invalid((doc) => {
    doc.links[0].to = [doc.links[0].from]
  }, /target/)
  invalid((doc) => {
    doc.links[0].path = ['id']
  }, /owner/)
  invalid((doc) => {
    doc.links.push(doc.links[0])
  }, /Duplicate/)
  invalid((doc) => {
    doc.rows.push({ id: 'not-in-table' })
  }, /Unreachable/)
  invalid((doc) => {
    doc.collections.works.indexes[0].fields = ['toString']
  }, /path/)
  assert.throws(() => openCatalogs({ ...catalog, extra: 'unknown' }))
  assert.throws(() => openCatalogs({ ...catalog, format: 'everlight.game-data/9' }))
  assert.throws(() => querySchema.parse({ select: { kind: 'eval', expression: '1+1' }, follow: [] }))
})

test('Plain transfer rows reject cyclic, excessively deep and silently lossy values before recursive parsing', () => {
  const row: Record<string, unknown> = { id: 'test' }
  const data = {
    format: 'everlight.game-data/1',
    schemaVersion: 1,
    rows: [row],
    links: [],
    collections: { tests: { key: ['id'], rows: [0], indexes: [] } },
  }
  row.details = row
  assert.throws(() => openCatalogs(data), /깊이/)
  row.details = Array.from({ length: 70 }).reduce((nested) => [nested], 0 as unknown)
  assert.throws(() => openCatalogs(data), /깊이/)
  row.details = new Date()
  assert.throws(() => openCatalogs(data), /직렬화/)
  row.details = JSON.parse('{"__proto__":"hidden"}')
  assert.throws(() => openCatalogs(data), /__proto__/)
  delete row.details
  const collections = { ...data.collections, ['__proto__']: data.collections.tests }
  assert.throws(() => openCatalogs({ ...data, collections }), /__proto__/)
})
