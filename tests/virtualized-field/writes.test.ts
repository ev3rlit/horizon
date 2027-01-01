import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import * as field from 'everlight-engine/field'
import * as observation from 'everlight-engine/observation'
import * as representation from '@everlight/rendering/representation'
import { scope, take, fails } from './transfer-fixture.js'

const origin = [0, 0, 0] as const
const spec: field.TileSpec = {
  scope,
  origin,
  counts: [3, 2, 1],
  side: 3,
  at: 0,
  revision: 0,
  originRevision: 0,
  unit: 'kg/m^3',
  cellM: 0.5,
  missing: 'unknown',
}
const size = [9, 6, 3] as const
const values = () => Float64Array.from({ length: 162 }, (_, i) => (1 + ((i * 17) % 23)) / 7)
const input = (data: Float64Array) => ({ start: origin, size, values: data })
const create = (data: Float64Array = values()) => take(field.tiles(spec, input(data)))
const request = (g: field.TiledField, pages: field.TileEdit['pages']) => ({
  scope,
  unit: g.spec.unit,
  baseRevision: g.spec.revision,
  at: g.spec.at + 1,
  pages,
})
const edit = (g: field.TiledField, pages: field.TileEdit['pages']) => take(g.edit(request(g, pages)))
const sha = (x: unknown) => 'sha256:' + createHash('sha256').update(JSON.stringify(x)).digest('hex')
function pin(g: field.TiledField) {
  const { at, revision } = g.spec
  const grant = observation.authorize({
    id: 'lens',
    scope: scope.id,
    generation: scope.generation,
    fields: ['dust', 'scalar'],
    span: [0, 1000],
  })
  const read = take(
    observation.pin(
      {
        source: 'live',
        scope: scope.id,
        generation: scope.generation,
        at,
        revision,
        committedThrough: at,
        producerClock: 'sim',
        frameOfReference: 'room',
        values: { dust: g, scalar: 42 },
      },
      grant,
    ),
  )
  return { read, grant }
}
test('04D direct periodic rows read the previous revision across both seams and conserve each row', () => {
  let data: Float64Array = values()
  const a = create(data)
  let g = a
  for (const courant of [0, 1, -1, 0.375, -0.125, 0.25, -0.75]) {
    const previous = data
    data = take(field.periodicX(previous, size[0], courant))
    const fromArray = edit(g, input(data))
    const direct = edit(g, { periodicX: courant })
    assert.deepEqual(direct.pages, fromArray.pages)
    assert.deepEqual(direct.work, fromArray.work)
    assert.deepEqual(direct.reference, fromArray.reference)
    for (let h = 0; h < previous.length; h += 9) {
      let sum = 0
      for (let x = 0; x < 9; x++) {
        const neighbor = h + ((x + (courant < 0 ? 1 : 8)) % 9)
        const c = Math.abs(courant)
        assert.equal(data[h + x], (1 - c) * previous[h + x] + c * previous[neighbor])
        sum += data[h + x] - previous[h + x]
      }
      assert.ok(Math.abs(sum) < 1e-12)
    }
    g = direct
  }
  assert.deepEqual(a.pages, create().pages)
  for (const side of [1, 2, 3]) {
    const grid = take(
      field.tiles({ ...spec, side, counts: [1, 1, 1], unit: 'kg' }, [
        { index: origin, values: Array.from({ length: side ** 3 }, (_, i) => i) },
      ]),
    )
    const moved = edit(grid, { periodicX: -0.5 })
    assert.deepEqual(
      moved.pages[0].values,
      Array.from(take(field.periodicX(Float64Array.from(grid.pages[0].values), side, -0.5))),
    )
  }
})
test('04D invalid staged input cannot publish a partial revision or alter an existing pin', () => {
  const g = create()
  const { read } = pin(g)
  for (const c of [1.01, -2, Infinity, NaN]) fails(g.edit(request(g, { periodicX: c })), 'field.cfl')
  let invoked = 0
  const getter = Object.defineProperty({}, 'periodicX', {
    enumerable: true,
    get() {
      invoked++
      return 1
    },
  }) as { periodicX: number }
  fails(g.edit(request(g, getter)), 'field.schema')
  assert.equal(invoked, 0)
  const source = values()
  source.fill(9)
  source[source.length - 1] = Number.NaN
  fails(g.edit(request(g, input(source))), 'field.support')
  source[source.length - 1] = -1
  const negative = create(source)
  fails(negative.edit(request(negative, { periodicX: 0.5 })), 'field.balance')
  const mixed = { ...input(values()), periodicX: 0.5 }
  fails(g.edit(request(g, mixed)), 'field.schema')
  const gap = take(field.tiles({ ...spec, missing: 'zero' }, g.pages.slice(1)))
  fails(gap.edit(request(gap, { periodicX: 0.25 })), 'field.missing')
  const optical = take(field.tiles({ ...spec, unit: '1/m' }, g.pages))
  fails(optical.edit(request(optical, { periodicX: 0.25 })), 'field.unit')
  assert.equal(take(observation.page(read, 'dust', '0,0,0')), g.pages[0])
  assert.deepEqual(g.pages, create().pages)
  assert.deepEqual(edit(g, input(values())).work.changed, [])
  read.release()
})
test('04D one unpublished scratch buffer is reused and never aliases a reader or a branch', () => {
  const source = values().fill(1)
  const g = create(source)
  source.fill(9)
  assert.equal(g.work.inspected, 162)
  assert.equal(g.work.allocated, 54)
  assert.equal(g.work.retained, 27)
  assert.ok(g.pages.every((p) => p.values === g.pages[0].values && Object.isFrozen(p.values)))
  const { read } = pin(g)
  const copies = edit(g, input(source))
  source.fill(0)
  const b = edit(g, input(source))
  assert.notEqual(copies.pages[0].values, b.pages[0].values)
  assert.equal(copies.pages[5].values[26], 9)
  assert.equal(b.pages[5].values[26], 0)
  assert.equal(take(observation.page(read, 'dust', '2,1,0')), g.pages[5])
  assert.equal(g.pages[5].values[26], 1)
  const { read: next } = pin(copies)
  assert.deepEqual(
    take(observation.changes(read, next, 'dust')).keys,
    copies.work.changed.map((c) => c.key).sort(),
  )
  next.release()
  read.release()
})
test('04D mixed prefix, sparse, full, signed-zero and crossing-window changes match a fresh rebuild', () => {
  const data = values().fill(0)
  let g = create(data)
  let seed = 41
  const draw = (n: number) => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) % n
  for (let step = 0; step < 80; step++) {
    const start = size.map((n) => draw(n)) as [number, number, number]
    const ext = size.map((n, i) => 1 + draw(n - start[i])) as [number, number, number]
    const patch = new Float64Array(ext[0] * ext[1] * ext[2])
    let k = 0
    for (let z = 0; z < ext[2]; z++)
      for (let y = 0; y < ext[1]; y++)
        for (let x = 0; x < ext[0]; x++) {
          const i = start[0] + x + 9 * (start[1] + y + 6 * (start[2] + z))
          patch[k++] = data[i] = [0, -0, 1, 2, data[i], data[i]][draw(6)]
        }
    const h = edit(g, { start, size: ext, values: patch })
    patch.fill(99)
    const rebuilt = create(data)
    const expected = []
    for (const [i, page] of rebuilt.pages.entries()) {
      const offsets = page.values.flatMap((v, j) => (Object.is(v, g.pages[i].values[j]) ? [] : [j]))
      if (offsets.length)
        expected.push({ key: page.index.join(','), cells: offsets.length === 27 ? 'all' : offsets })
      else assert.equal(h.pages[i], g.pages[i])
    }
    assert.deepEqual(h.work.changed, expected)
    assert.deepEqual(h.pages, rebuilt.pages)
    for (let level = 0; level < h.levels; level++) {
      for (let x = 0; x < Math.ceil(3 / 2 ** level); x++)
        for (let y = 0; y < Math.ceil(2 / 2 ** level); y++)
          assert.deepEqual(take(h.summary(level, [x, y, 0])), take(rebuilt.summary(level, [x, y, 0])))
    }
    assert.equal(h.reference.digest, sha(rebuilt.pages.map(sha)))
    g = h
  }
})
test('04D deferred aggregates reject leaf and ancestor overflow atomically before publication', () => {
  const spec1 = { ...spec, side: 1, counts: [3, 1, 1] as const }
  const page = (x: number, v: number) => ({ index: [x, 0, 0] as const, values: [v] })
  const m = Number.MAX_VALUE
  const base = take(field.tiles(spec1, [page(0, m), page(1, -m), page(2, 1)]))
  const previous = take(base.summary(2, origin))
  fails(base.edit(request(base, [page(1, m)])), 'field.capacity')
  fails(field.tiles(spec, [{ index: origin, values: Array(27).fill(m) }]), 'field.capacity')
  assert.equal(previous.sum, 1)
  const child = edit(base, [page(0, 1), page(1, 2)])
  assert.equal(take(child.summary(2, origin)).sum, 4)
  assert.deepEqual(take(base.summary(2, origin)), previous)
  const partial = take(field.tiles({ ...spec1, missing: 'zero' }, [page(0, 2)]))
  assert.equal(take(partial.summary(2, origin)).min, 0)
  const filled = edit(partial, [page(1, 3), page(2, 7)])
  assert.equal(take(filled.summary(2, origin)).min, 2)
  assert.equal(take(filled.summary(2, origin)).sum, 12)
})
test('04D a live pin, built-in sampler and medium use identity until an explicit content read', (t) => {
  const source = values(),
    g = create(source)
  const pages = new Set(g.pages.map((p) => p.values))
  let serializations = 0
  const stringify = JSON.stringify
  t.mock.method(JSON, 'stringify', (value: unknown, ...args: []) => {
    if (pages.has(value as number[])) serializations++
    return stringify(value, ...args)
  })
  const { read, grant } = pin(g)
  const channel = field.define('dust', {
    owner: 'matter',
    domain: { axes: 'xyz', unit: 'm', space: 'room', clock: 'sim', boundary: 'reject' },
    value: { shape: 'scalar', quantity: 'density', unit: 'kg/m^3', support: 'cellMean' },
  })
  const plan = take(
    field.compile({
      fields: [channel],
      outputs: { local: field.at(channel, { x: 0.25, y: 0.25, z: 0.25 }) },
    }),
  )
  const p = take(g.provider('matter', read, 'dust'))
  const reader = take(plan.open({ observation: read, providers: { dust: p } }))
  assert.equal(take(reader.read()).values.local, source[0])
  const medium = representation.prepareMedium('dust', 'visible')(read, {
    start: origin,
    size,
    band: 'visible',
    coefficient: 1,
  })
  assert.ok(medium.image(9, 6).every(Number.isFinite))
  assert.equal(serializations, 0)
  assert.deepEqual(read.values.dust, g.reference)
  assert.equal(read.values.scalar, 42)
  assert.equal(serializations, g.pages.length)
  assert.equal(g.reference.digest, sha(g.pages.map(sha)))
  assert.equal(read.values.dust, g.reference)
  assert.equal(serializations, g.pages.length)
  const next = edit(g, { start: origin, size: [1, 1, 1], values: Float64Array.of(0) })
  assert.equal(next.reference.digest, sha(next.pages.map(sha)))
  assert.equal(serializations, g.pages.length)
  grant.revoke()
  fails(reader.read(), 'field.authority')
  medium.release()
  reader.release()
  read.release()
  const pending = pin(create()).read
  pending.release()
  assert.equal(pending.values.dust, undefined)
  fails(observation.page(pending, 'dust', '0,0,0'), 'cine.authority')
})

test('04D transport wraps at declared cells inside tiles without reading inactive neighbours', () => {
  for (const [x, width] of [
    [1, 1],
    [2, 2],
    [1, 7],
    [3, 6],
    [0, 8],
    [4, 2],
    [0, 9],
  ])
    for (const periodicX of [-0.35, 0.6]) {
      const data = values()
      const g = create(data)
      const start = [x, 1, 1] as const
      const extent = [width, 4, 2] as const
      const active = Float64Array.from(
        { length: width * 8 },
        (_, i) =>
          data[
            x +
              (i % width) +
              9 * (1 + (Math.floor(i / width) % 4) + 6 * (1 + Math.floor(i / (4 * width))))
          ],
      )
      const expected = edit(g, {
        start,
        size: extent,
        values: take(field.periodicX(active, width, periodicX)),
      })
      const actual = edit(g, { start, size: extent, periodicX })
      assert.deepEqual(actual.pages, expected.pages)
      assert.deepEqual(actual.work, expected.work)
      assert.equal(actual.work.inspected, width * 8)
      const partial = take(field.tiles({ ...spec, counts: [5, 5, 5] }, g.pages))
      assert.deepEqual(edit(partial, { start, size: extent, periodicX }).pages, expected.pages)
      fails(partial.edit(request(partial, { periodicX })), 'field.missing')
    }
  const g = create()
  for (const bad of [
    { periodicX: 0.1, start: origin },
    { periodicX: 0.1, size },
  ])
    fails(g.edit(request(g, bad as unknown as field.TileEdit['pages'])), 'field.schema')
})

test('04D matching source pages share a solve only with the identical seam and local edge', () => {
  const source = Float64Array.from({ length: 162 }, (_, i) => 1 + (i % 3))
  const g = create(source)
  for (const [x, width] of [
    [0, 9],
    [0, 7],
    [1, 8],
    [0, 8],
    [2, 7],
  ]) {
    for (const periodicX of [-0.25, 0.5]) {
      const start = [x, 0, 0] as const
      const size = [width, 6, 3] as const
      const mass = Float64Array.from(
        { length: width * 18 },
        (_, i) => source[x + (i % width) + 9 * Math.floor(i / width)],
      )
      const fromArray = edit(g, { start, size, values: take(field.periodicX(mass, width, periodicX)) })
      const direct = edit(g, { start, size, periodicX })
      assert.deepEqual(direct.pages, fromArray.pages)
      assert.deepEqual(direct.work.changed, fromArray.work.changed)
      if (width === 9) {
        assert.equal(direct.work.inspected, 27)
        assert.equal(direct.work.allocated, 27)
        assert.equal(direct.work.cells, 162)
      }
    }
  }
  source[8] = 21
  const h = create(source)
  const advanced = edit(h, { periodicX: 0.5 })
  assert.deepEqual(advanced.pages, create(take(field.periodicX(source, 9, 0.5))).pages)
  assert.notEqual(advanced.pages[0].values[0], advanced.pages[1].values[0])
})
