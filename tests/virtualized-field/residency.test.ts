import test from 'node:test'
import assert from 'node:assert/strict'
import * as field from 'everlight-engine/field'
import * as observation from 'everlight-engine/observation'
import * as representation from '@everlight/rendering/representation'
import { z } from 'zod'
import { fails, take, scope } from './transfer-fixture'

const spec: field.TileSpec = {
  scope,
  revision: 4,
  at: 2,
  originRevision: 1,
  origin: [0, 0, 0],
  counts: [3, 2, 2],
  side: 2,
  cellM: 0.5,
  unit: 'kg/m^3',
  missing: 'zero',
}
const origin = [0, 0, 0] as const
const first = { index: origin, values: [1, 2, 3, 4, 5, 6, 7, 8] }
const last = { index: [2, 1, 1] as const, values: Array<number>(8).fill(2) }
const sparse = () => take(field.tiles(spec, [last, first]))
const edit = {
  scope,
  baseRevision: 4,
  at: 3,
  unit: 'kg/m^3',
  pages: [{ ...first, values: [3, ...first.values.slice(1)] }],
} as const

function pin(t: field.TiledField) {
  const {
    spec: { scope, revision, originRevision, at },
  } = t
  const grant = observation.authorize({
    id: scope.id + 'Reader',
    scope: scope.id,
    generation: scope.generation,
    span: [0, 100],
    fields: ['dust', 'tile'],
  })
  const grid = take(t.page(origin))
  const read = take(
    observation.pin(
      {
        source: 'live',
        scope: scope.id,
        generation: scope.generation,
        revision,
        at,
        originRevision,
        committedThrough: at,
        producerClock: 'sim',
        frameOfReference: 'room',
        values: { dust: t.reference, tile: { ...grid, band: 'visible', coefficient: 1 } },
      },
      grant,
    ),
  )
  return { grant, read }
}

test('A4.3 dense, sparse and clipped octree summaries agree at every cell and its ownership boundaries', () => {
  const all = Array.from({ length: 12 }, (_, i) => {
    const index = [i % 3, Math.floor(i / 3) % 2, Math.floor(i / 6)] as const
    return { index, values: i === 0 ? first.values : i === 11 ? last.values : Array<number>(8).fill(0) }
  })
  const dense = take(field.tiles(spec, all))
  const compressed = sparse()
  assert.equal(compressed.levels, 3)
  assert.equal(compressed.pages.length, 2)
  assert.deepEqual(take(compressed.summary(2, origin)), {
    count: 96,
    min: 0,
    max: 8,
    sum: 52,
    mean: 52 / 96,
  })
  assert.deepEqual(take(compressed.summary(1, [1, 0, 0])), {
    count: 32,
    min: 0,
    max: 2,
    sum: 16,
    mean: 0.5,
  })
  assert.deepEqual(take(dense.summary(2, origin)), take(compressed.summary(2, origin)))
  assert.equal(take(compressed.sample([3, 2, 2])), 2)
  assert.equal(take(compressed.sample([1, 0, 0])), 0)
  fails(compressed.sample([3.1, 0, 0]), 'field.axes')
  let total = 0
  for (let x = 0; x < 6; x++)
    for (let y = 0; y < 4; y++)
      for (let z = 0; z < 4; z++) {
        const p = [x * 0.5 + 0.25, y * 0.5 + 0.25, z * 0.5 + 0.25] as const
        const value = take(dense.sample(p))
        total += value
        assert.equal(take(compressed.sample(p)), value)
      }
  assert.equal(total, 52)
  const unknown = take(field.tiles({ ...spec, missing: 'unknown' }, [first, last]))
  fails(unknown.summary(2, origin), 'field.missing')
  fails(unknown.sample([1, 0, 0]), 'field.missing')
  fails(field.tiles(spec, [first, first]), 'field.overlap')
  const replay = JSON.parse(JSON.stringify({ spec: compressed.spec, pages: compressed.pages }))
  assert.deepEqual(
    take(take(field.tiles(replay.spec, replay.pages)).summary(2, origin)),
    take(compressed.summary(2, origin)),
  )
})

test('A4.3 edited pages change only the next version. Provider, operation and medium all consume the same pin', () => {
  const source = sparse(),
    { read, grant } = pin(source)
  const density = field.define('dust', {
    owner: 'matter',
    domain: { axes: 'xyz', unit: 'm', space: 'room', clock: 'sim', boundary: 'reject' },
    value: { shape: 'scalar', quantity: 'density', unit: 'kg/m^3', support: 'cellMean' },
  })
  const expression = take(
    field.compile({
      fields: [density],
      outputs: { local: field.at(density, { x: 0.25, y: 0.25, z: 0.25 }) },
    }),
  )
  const provider = take(source.provider('matter', read, 'dust'))
  const different = take(field.tiles(spec, [first]))
  fails(different.provider('matter', read, 'dust'), 'field.stale')
  const reader = take(expression.open({ observation: read, providers: { dust: provider } }))
  assert.equal(take(reader.read()).values.local, 1)
  const before = representation.medium(read, 'tile')
  const after = take(source.edit(edit))
  assert.equal(take(after.summary(2, origin)).sum, 54)
  assert.equal(take(source.summary(2, origin)).sum, 52)
  assert.equal(source.pages[1], after.pages[1])
  const other = pin(after)
  const replacement = representation.medium(other.read, 'tile')
  assert.equal(before.image(2, 2)[2], Math.exp(-1.5))
  assert.equal(replacement.image(2, 2)[2], Math.exp(-2.5))
  assert.equal(take(reader.read()).values.local, 1)
  const next = take(
    expression.open({
      observation: other.read,
      providers: { dust: take(after.provider('matter', other.read, 'dust')) },
    }),
  )
  assert.equal(take(next.read()).values.local, 3)
  fails(after.provider('matter', read, 'dust'), 'field.stale')
  fails(source.edit({ ...edit, unit: 'K' }), 'field.unit')
  fails(source.edit({ ...edit, at: 2 }), 'field.stale')
  fails(after.edit(edit), 'field.stale')
  const shifted = take(source.edit({ ...edit, origin: [100, 0, 0] }))
  assert.equal(shifted.spec.originRevision, 2)
  assert.equal(take(shifted.sample([100.25, 0.25, 0.25])), 3)
  fails(shifted.sample([0.25, 0.25, 0.25]), 'field.axes')
  grant.revoke()
  fails(reader.read(), 'field.authority')
  assert.throws(() => before.image(2, 2))
  assert.equal(take(next.read()).values.local, 3)
  reader.release()
  next.release()
  before.release()
  replacement.release()
  read.release()
  other.read.release()
})

test('A4.3 fixed and automatic representation plans use the same version; search exhaustion stays distinct', () => {
  const source = sparse(),
    { read } = pin(source)
  const offers = ['dense', 'sparse', 'summary']
  const integral = representation.provider(
    z.strictObject({ mode: z.enum(['dense', 'sparse', 'summary']) }),
    () => ({ provides: ['cellTotal'] }),
    ({ mode }, [reference]) => {
      assert.deepEqual(reference, source.reference)
      let sum = 0
      if (mode === 'summary') sum = take(source.summary(source.levels - 1, origin)).sum
      else if (mode === 'sparse') for (const tile of source.pages) for (const x of tile.values) sum += x
      else
        for (let i = 0; i < 12; i++) {
          const tile = take(source.page([i % 3, Math.floor(i / 3) % 2, Math.floor(i / 6)]))
          for (const x of tile.values) sum += x
        }
      return sum * source.spec.cellM ** 3
    },
  )
  const program = representation.compile(
    {
      version: 1,
      subject: 'dust',
      offers: offers.map((id) => ({ id, from: 'dust', use: 'dust.integral@1', options: { mode: id } })),
      demands: [{ id: 'mass', requires: ['cellTotal'] }],
    },
    { dust: { provides: ['density'] } },
    { 'dust.integral@1': integral },
  )
  assert.deepEqual(program.evaluate(read, offers), [6.5, 6.5, 6.5])
  const version = representation.version(read)
  const routes = offers.map((offer, i) => ({
    offer,
    version,
    pages: [{ id: offer, bytes: [384, 64, 32][i], ready: true }],
    measurement: { profile: 'controlled', gpuMs: 3 - i, cpuMs: 1, setupMs: 0 },
  }))
  const consumers = [{ id: 'cloud', demand: 'mass', routes }]
  const budget = { deviceBytes: 512, profile: 'controlled' }
  assert.equal(representation.plan(program, read, consumers, budget).current?.choices[0].offer, 'dense')
  assert.equal(
    representation.plan(program, read, consumers, { ...budget, automatic: true }).current?.choices[0]
      .offer,
    'summary',
  )
  const changed = pin(take(source.edit(edit)))
  assert.equal(representation.plan(program, changed.read, consumers, budget).status, 'unsatisfied')
  const many = Array.from({ length: 5 }, (_, i) => ({ ...consumers[0], id: 'eye' + i }))
  assert.equal(
    representation.plan(program, read, many, { deviceBytes: 0, searchLimit: 81 }).status,
    'searchLimit',
  )
  read.release()
  changed.read.release()
})

test('A4.3 simultaneous old/new pages, held GPU fence, release, re-entry and revoked late results', async () => {
  const old = sparse(),
    next = take(old.edit(edit))
  const requests = [old, next].map((t) => {
    const { grant, read } = pin(t)
    return {
      grant,
      read,
      page: {
        read,
        id: 'tile' + read.revision,
        output: 'tile',
        quality: 'native',
        scope: read.scope,
        generation: read.generation,
        at: read.at,
        data: new Uint8Array(Float32Array.from(take(t.page(origin)).values).buffer),
      },
    }
  })
  const uploads: number[] = []
  const cache = representation.createResidency({
    device: 'fixture',
    bytes: 64,
    uploadBytes: 32,
    async write(chunk) {
      uploads.push(new Float32Array(chunk.data.buffer, chunk.data.byteOffset, 8)[0])
    },
  })
  const reserve = (n: number) => cache.reserve(requests[n].page, requests[n].grant)
  let seq = 0
  async function ready(lease: representation.ResidencyLease) {
    cache.begin(++seq)
    cache.advance(lease)
    await cache.flush()
    cache.begin(++seq)
    assert.equal(cache.publish([lease]), true)
  }
  const a = await reserve(0)
  await ready(a)
  const fence = cache.submit([a])
  const b = await reserve(1)
  await ready(b)
  assert.equal(cache.stats().used, 64)
  cache.release(a)
  assert.equal(cache.stats().used, 64)
  assert.equal(cache.slots(b).length, 1)
  cache.complete(fence)
  assert.equal(cache.stats().used, 32)
  cache.release(b)
  assert.equal(cache.stats().used, 0)
  const replay = await reserve(1)
  await ready(replay)
  assert.deepEqual(uploads, [1, 3, 3])
  const late = await reserve(0)
  cache.begin(++seq)
  cache.advance(late)
  requests[0].grant.revoke()
  await cache.flush()
  cache.begin(++seq)
  assert.throws(() => cache.publish([late]))
  cache.release(late)
  cache.release(replay)
  assert.equal(cache.stats().used, 0)
  requests.forEach((r) => r.read.release())
})
