import test from 'node:test'
import assert from 'node:assert/strict'
import * as observation from 'everlight-engine/observation'
import * as field from 'everlight-engine/field'
import * as representation from '@everlight/rendering/representation'
import * as offline from '@everlight/rendering/offline'
import type { HostContext } from '@everlight/rendering/host'
import * as persistence from 'everlight-engine/persistence'
import { take, scope, fails, setup, advance, grams, data } from './transfer-fixture.js'

const start = [0, 0, 0] as const,
  size = [8, 6, 4] as const
const spec: field.TileSpec = {
  scope,
  at: 0,
  revision: 0,
  originRevision: 0,
  side: 2,
  counts: [4, 3, 2],
  origin: [1, 2, 3],
  cellM: 0.5,
  unit: 'kg/m^3',
  missing: 'unknown',
}
const window = { start, size, band: 'visible', coefficient: 0.75 }
const initial = () => Float64Array.from({ length: 192 }, (_, i) => 0.0001 * (i + 1))
const create = (values = initial()) => take(field.tiles(spec, { start, size, values }))
const edit = (g: field.TiledField, pages: field.TileInput, origin?: field.Triple) =>
  take(
    g.edit({
      scope: g.spec.scope,
      at: g.spec.at + 1,
      baseRevision: g.spec.revision,
      unit: g.spec.unit,
      pages,
      origin,
    }),
  )
const observe = (g: field.TiledField, dust: unknown = g) => {
  const { scope, revision, at, originRevision } = g.spec
  const grant = observation.authorize({
    scope: scope.id,
    generation: scope.generation,
    id: 'lens',
    fields: ['dust'],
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
        originRevision,
        values: { dust },
        committedThrough: at,
      },
      grant,
    ),
  )
  return { read, grant }
}
function pagesOf(values: Float64Array) {
  return Array.from({ length: 24 }, (_, i) => {
    const index = [i % 4, Math.floor(i / 4) % 3, Math.floor(i / 12)] as const
    return {
      index,
      values: Array.from(
        { length: 8 },
        (_, j) =>
          values[
            2 * index[0] +
              (j % 2) +
              8 * (2 * index[1] + (Math.floor(j / 2) % 2) + 6 * (2 * index[2] + Math.floor(j / 4)))
          ],
      ),
    }
  })
}
function oracle(g: field.TiledField, data: Float64Array) {
  const all = take(field.tiles(g.spec, pagesOf(data).reverse()))
  assert.deepEqual(g.reference, all.reference)
  assert.deepEqual(g.pages, all.pages)
  for (let l = 0; l < g.levels; l++)
    for (let x = 0; x < Math.ceil(4 / 2 ** l); x++)
      for (let y = 0; y < Math.ceil(3 / 2 ** l); y++)
        for (let z = 0; z < Math.ceil(2 / 2 ** l); z++)
          assert.deepEqual(take(g.summary(l, [x, y, z])), take(all.summary(l, [x, y, z])))
}

test('04C every dirty ancestor agrees with a complete rebuild across moving tile boundaries', () => {
  const values = initial()
  let g = create(values)
  oracle(g, values)
  for (let i = 0; i < 32; i++) {
    const x = i % 6,
      y = i % 5,
      z = i % 3
    const patch = Float32Array.from({ length: 12 }, (_, j) => i + j + 0.125)
    const next = edit(g, { start: [x, y, z], size: [3, 2, 2], values: patch })
    for (let j = 0; j < 12; j++)
      values[x + (j % 3) + 8 * (y + (Math.floor(j / 3) % 2) + 6 * (z + Math.floor(j / 6)))] = patch[j]
    assert.equal(next.work.inspected, 12)
    for (const [j, p] of next.pages.entries()) {
      const changed = next.work.changed.some((c) => c.key === p.index.join(','))
      assert.equal(p === g.pages[j], !changed)
    }
    patch.fill(NaN)
    oracle(next, values)
    g = next
  }
  const same = edit(g, { start, size, values })
  assert.deepEqual(same.work, {
    inspected: 192,
    cells: 0,
    allocated: 0,
    retained: 0,
    summaries: 0,
    changed: [],
  })
  values[0] = -0
  const one = edit(same, { start, size: [1, 1, 1], values: values.subarray(0, 1) })
  assert.equal(one.work.summaries, g.levels)
  assert.equal(one.work.allocated, 8)
  assert.equal(one.work.cells, 1)
  assert.ok(Object.is(one.pages[0].values[0], -0))
  assert.ok(!Object.is(g.pages[0].values[0], -0))
  oracle(one, values)
})

test('04C typed windows reject invalid extents, untrusted buffers, missing neighbors and malformed writes atomically', () => {
  const g = create()
  const page = { start, size: [1, 1, 1] as const, values: new Float64Array([4]) }
  fails(field.tiles(spec, page), 'field.missing')
  const sparse = take(field.tiles({ ...spec, missing: 'zero' }, page))
  assert.deepEqual(sparse.pages[0].values, [4, 0, 0, 0, 0, 0, 0, 0])
  const detached = new Float32Array(1)
  structuredClone(detached, { transfer: [detached.buffer] })
  let calls = 0
  const accessor = Object.defineProperty({ ...page }, 'values', {
    get() {
      calls++
      return page.values
    },
  })
  for (const bad of [
    { ...page, start: [8, 0, 0] },
    { ...page, start: [0.1, 0, 0] },
    { ...page, size: [1, 2, 1] },
    { ...page, values: new Float64Array([Infinity]) },
    { ...page, values: new Uint8Array(1) },
    { ...page, values: detached },
    { ...page, values: new Float64Array(new SharedArrayBuffer(8)) },
    accessor,
  ]) {
    const change = { scope, baseRevision: 0, at: 1, unit: spec.unit, pages: bad as field.TileInput }
    assert.equal(g.edit(change).ok, false)
  }
  assert.equal(calls, 0)
  oracle(g, initial())
})

test('04C old optical readers stay stable, idle storage is reused, external samples remain detached', () => {
  const bind = representation.prepareMedium('dust', 'visible')
  const g = create(),
    a = observe(g)
  const old = bind(a.read, window),
    original = old.image(9, 7)
  assert.equal(take(observation.page(a.read, 'dust', '0,0,0')), g.pages[0])
  assert.ok(g.provider('weather', a.read, 'dust').ok)
  const branch = take(field.tiles(g.spec, g.pages))
  fails(branch.provider('weather', a.read, 'dust'), 'field.stale')
  const patch = { start: [2, 2, 1] as const, size: [1, 1, 1] as const, values: new Float64Array([4]) }
  const bGrid = edit(g, patch)
  const b = observe(bGrid)
  assert.deepEqual(take(observation.changes(a.read, b.read, 'dust')), { full: false, keys: ['1,1,0'] })
  const m = bind(b.read, window)
  assert.equal(m.work().evaluated, 1)
  assert.equal(m.work().copiedBytes, 192 * 5 + 24 * 8)
  assert.notDeepEqual(m.image(9, 7), original)
  assert.deepEqual(old.image(9, 7), original)
  const exported = m.sampled().volume!.block
  exported.density.fill(10)
  assert.notDeepEqual(m.sampled().volume!.block.density, exported.density)
  a.grant.revoke()
  assert.throws(() => old.image(1, 1))
  old.release()
  a.read.release()
  const prev = m.image(8, 9)
  m.release()
  b.read.release()
  const cGrid = edit(bGrid, patch)
  const c = observe(cGrid)
  const n = bind(c.read, window)
  assert.deepEqual(n.work(), { full: false, evaluated: 0, allocatedBytes: 0, copiedBytes: 0 })
  assert.deepEqual(n.image(8, 9), prev)
  n.release()
  c.read.release()
  const dGrid = edit(cGrid, { ...patch, values: new Float32Array([2]) })
  const d = observe(dGrid)
  const changed = bind(d.read, window)
  assert.deepEqual(changed.work(), { full: false, evaluated: 1, allocatedBytes: 0, copiedBytes: 0 })
  assert.notDeepEqual(changed.image(8, 9), prev)
  const oldValues = changed.image(13, 7)
  bind.clear()
  const rebuilt = bind(d.read, window)
  assert.equal(rebuilt.work().evaluated, 192)
  assert.deepEqual(rebuilt.image(13, 7), oldValues)
  const borrowed = changed.sampled()
  changed.release()
  rebuilt.release()
  d.read.release()
  assert.equal(borrowed.valid!(), false)
  assert.throws(() => changed.work())
})

test('04C cropped coordinates and full fallback preserve optical coefficients, offline depth and clip boundaries', () => {
  const bind = representation.prepareMedium('dust', 'visible')
  const g = create(),
    a = observe(g)
  const bounds = { ...window, start: [1, 1, 1] as const, size: [6, 4, 2] as const }
  const m = bind(a.read, bounds)
  const block = m.sampled().volume!.block
  assert.deepEqual(block.origin, [1.5, 2.5, 3.5])
  const local = Array.from(initial()).filter(
    (_, i) =>
      i % 8 >= 1 &&
      i % 8 < 7 &&
      Math.floor(i / 8) % 6 >= 1 &&
      Math.floor(i / 8) % 6 < 5 &&
      Math.floor(i / 48) >= 1 &&
      Math.floor(i / 48) < 3,
  )
  assert.deepEqual(
    block.density,
    Float32Array.from(local, (x) => x * window.coefficient),
  )
  const plain = observe(g, {
    origin: block.origin,
    size: block.size,
    cellM: 0.5,
    values: local,
    coefficient: window.coefficient,
    band: 'visible',
    unit: 'kg/m^3',
  })
  const legacy = bind(plain.read)
  const film = {
    width: 13,
    height: 9,
    radiance: new Float32Array(13 * 9 * 3).fill(1),
    depthM: Float64Array.from({ length: 13 * 9 }, (_, i) => (i % 11) / 2),
  }
  assert.deepEqual(offline.transmit(film, m), offline.transmit(film, legacy))
  m.release()
  legacy.release()
  plain.read.release()
  const b = edit(g, { start, size: [1, 1, 1], values: new Float64Array([7]) }),
    br = observe(b)
  assert.equal(bind(br.read, bounds).work().evaluated, 0)
  const moved = edit(b, [], [1, 8, 20]),
    mr = observe(moved)
  assert.equal(bind(mr.read, bounds).work().full, true)
  assert.equal(bind(mr.read, { ...bounds, coefficient: 3 }).work().full, true)
  const gap = observe(edit(edit(moved, []), []))
  assert.equal(bind(gap.read, { ...bounds, coefficient: 3 }).work().full, true)
  const clone = observe(take(field.tiles(moved.spec, moved.pages)))
  assert.equal(bind(clone.read, { ...bounds, coefficient: 3 }).work().full, true)
  for (const r of [a, br, mr, gap, clone]) r.read.release()
})

test('04C unavailable, invalid, revoked and fabricated projections cannot poison a subsequent full rebuild', () => {
  const bind = representation.prepareMedium('dust', 'visible')
  const g = create(),
    a = observe(g)
  const old = bind(a.read, window),
    expected = old.image(7, 7)
  old.release()
  const b = observe(edit(g, { start, size: [2, 1, 1], values: new Float64Array([1, -1]) }))
  assert.throws(() => bind(b.read, window).image(1, 1))
  const m = bind(a.read, window)
  assert.deepEqual(m.image(7, 7), expected)
  const blank = observe(take(field.tiles(spec, []))),
    forged = observe(g, g.reference)
  for (const r of [blank, forged]) assert.throws(() => bind(r.read, window).sampled())
  for (const options of [
    { ...window, band: 'ir' },
    { ...window, coefficient: undefined },
    { ...window, coefficient: Infinity },
    { ...window, start: [2, 2, 1] as const },
  ])
    assert.throws(() => bind(a.read, options).image(1, 1))
  const direct = observe(take(field.tiles({ ...spec, unit: '1/m' }, g.pages)))
  assert.throws(() => bind(direct.read, window).sampled())
  assert.equal(
    bind(direct.read, { start, size, band: 'visible' }).sampled().volume!.block.density[0],
    Math.fround(initial()[0]),
  )
  b.grant.revoke()
  assert.throws(() => bind(b.read, window))
  for (const r of [a, b, blank, forged, direct]) r.read.release()
})

test('04C explicit particles still match the periodic and Float32 reference bit for bit', () => {
  for (const side of [0.3, 1, 32, 128.5])
    for (const dt of [0, 1 / 60, 1.25]) {
      const src = Float32Array.from({ length: 1024 * 8 }, (_, i) =>
        i % 8 === 3 || i % 8 === 7 ? 2 : Math.sin(2 * i) * side * 3,
      )
      src.set([-0, 0, Math.fround(side), 2, -0, 0, 0, 0])
      const out = take(field.moveParticles(src, new Float32Array(src.length), side, dt))
      const expected = src.slice()
      for (let i = 0; i < src.length; i += 8) {
        expected[i + 7] += dt
        for (let k = 0; k < 3; k++) {
          const v = src[i + k] + src[i + k + 4] * dt
          const y = Math.fround(v - side * Math.floor(v / side))
          expected[i + k] = y === side ? 0 : y
        }
      }
      assert.deepEqual(new Uint32Array(out.buffer), new Uint32Array(expected.buffer))
    }
})

test('04C partial device writes require an adopted predecessor, including retry, revocation and storage loss', () => {
  const bind = representation.prepareMedium('dust', 'visible')
  let g = create()
  const frame = (grid: field.TiledField) => {
    const { read, grant } = observe(grid)
    const medium = bind(read, window)
    return {
      source: medium.sampled(),
      close() {
        medium.release()
        read.release()
        grant.revoke()
      },
    }
  }
  let live = frame(g)
  const host = representation.sampledHost(() => live.source)
  let generation = 1,
    writes: number[] = [],
    commit: (() => void) | undefined
  const state = {}
  const context: HostContext = {
    plan: { resources: [{ resource: { id: 'sampled.density' } }] },
    camera: { position: start },
    device: { capabilities: { limits: { storageBytes: 4096 } } },
    state: () => state,
    generation: () => generation,
    measure() {},
    input: () => host.inputs!['sampled.selection'](context),
    afterSubmit: (f: () => void) => {
      commit = f
    },
    writeBuffer: (_id: string, offset: number, data: Float32Array) => {
      assert.equal(offset % 16, 0)
      writes.push(data.byteLength)
    },
  } as unknown as HostContext
  function draw(accepted = true) {
    writes = []
    commit = undefined
    host.operations!['sampled.fill'](context)
    if (accepted) (commit as (() => void) | undefined)?.()
    return writes
  }
  const full = [192 * 4]
  assert.deepEqual(draw(), full)
  assert.deepEqual(draw(), [])
  function update(v: number) {
    live.close()
    g = edit(g, { start, size: [1, 1, 1], values: new Float64Array([v]) })
    live = frame(g)
  }
  update(0.5)
  assert.deepEqual(draw(false), [16])
  assert.deepEqual(draw(), full)
  update(0.8)
  assert.deepEqual(draw(), [16])
  generation++
  assert.deepEqual(draw(), full)
  update(0.9)
  live.source.volume!.block.density[191] = 7
  assert.deepEqual(draw(), [16, 16])
  live.source.volume!.block.density[191] = 0
  update(1.0)
  assert.deepEqual(draw(), [16, 16])
  update(1.0)
  assert.deepEqual(draw(), [])
  live.close()
  assert.throws(() => draw())
  assert.deepEqual(writes, [])
})

test('04C checkpoint writes only the changed content and replays the remaining transport in a new generation', async () => {
  const memory = persistence.memoryStore()
  let pageWrites = 0,
    roots = 0
  const slot = { key: 'harbor', plan: 'sand@1' }
  const store: persistence.SaveStore = {
    read: memory.read,
    write(key, expected, text) {
      if (key === slot.key) roots++
      else pageWrites++
      return memory.write(key, expected, text)
    },
  }
  const world = setup().open()
  const save = (g: field.TiledField, expected: number) =>
    field.checkpoint(world, {
      ...slot,
      store,
      seed: 42,
      expected,
      cursor: expected,
      pages: g.pages.map((p, i) => ({ id: 'tile' + i, format: 'mass@1', text: JSON.stringify(p) })),
    })
  const g = create()
  assert.equal(take(await save(g, 0)), 1)
  assert.equal(pageWrites, 24)
  advance(world, 1, 50000)
  const h = edit(g, { start, size: [1, 1, 1], values: new Float64Array([0.07]) })
  const held = observe(h)
  assert.equal(take(await save(h, 1)), 2)
  assert.deepEqual([roots, pageWrites], [2, 25])
  advance(world, 2, 200000)
  const reference = grams(world.read().state)
  world.dispose()
  const next = { ...scope, generation: 2 }
  const loaded = take(await field.recover({ ...slot, store, ...setup(next) }))
  assert.equal(loaded.boundary.cursor, 1)
  assert.deepEqual(grams(loaded.world.read().state), data.sand.statesG[1])
  const restored = take(
    field.tiles(
      { ...h.spec, scope: next },
      loaded.pages.map((p) => JSON.parse(p.text)),
    ),
  )
  assert.equal(restored.reference.digest, h.reference.digest)
  const now = observe(restored)
  assert.equal(take(observation.changes(held.read, now.read, 'dust')).full, true)
  assert.notEqual(
    take(observation.page(held.read, 'dust', '0,0,0')),
    take(observation.page(now.read, 'dust', '0,0,0')),
  )
  advance(loaded.world, 2, 200000)
  assert.deepEqual(grams(loaded.world.read().state), reference)
  assert.deepEqual(reference, data.sand.statesG[4])
  loaded.world.dispose()
  held.read.release()
  now.read.release()
})
