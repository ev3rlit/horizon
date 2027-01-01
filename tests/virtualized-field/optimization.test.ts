import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import * as field from 'everlight-engine/field'
import * as observation from 'everlight-engine/observation'
import * as cpu from 'everlight-engine/cpu/node'
import * as representation from '@everlight/rendering/representation'
import { scope, take } from './transfer-fixture.js'

const origin = [0, 0, 0] as const
const spec: field.TileSpec = {
  scope,
  revision: 0,
  at: 0,
  originRevision: 0,
  counts: [4, 1, 1],
  origin,
  side: 2,
  cellM: 1,
  unit: 'kg/m^3',
  missing: 'unknown',
}
const sha = (data: unknown) =>
  'sha256:' + createHash('sha256').update(JSON.stringify(data)).digest('hex')
function observe(dust: unknown) {
  const grant = observation.authorize({
    id: 'camera',
    scope: scope.id,
    generation: 1,
    fields: ['dust'],
    span: [0, 4],
  })
  return observation.pin(
    {
      source: 'live',
      scope: scope.id,
      generation: 1,
      at: 0,
      revision: 0,
      committedThrough: 0,
      values: { dust },
    },
    grant,
  )
}

test('04 preserves page bytes, exact signed cells and previous revisions across repeated and different payloads', () => {
  const rows = Array.from({ length: 4 }, (_, i) => ({
    index: [i, 0, 0] as const,
    values: [i === 2 ? -0 : 0, 1e-7, 1e22, 4, -7.5, 6, 1e-10, i === 3 ? 9 : 8],
  }))
  const a = take(field.tiles(spec, [rows[3], rows[0], rows[1], rows[2]]))
  assert.equal(a.reference.digest, sha(rows.map(sha)))
  assert.deepEqual(a.pages, rows)
  assert.ok(
    a.pages.every((p) => Object.isFrozen(p) && Object.isFrozen(p.index) && Object.isFrozen(p.values)),
  )
  assert.equal(Object.is(a.pages[2].values[0], -0), true)
  rows[1].values[6] = 15
  const b = take(
    a.edit({ scope, baseRevision: 0, at: 1, unit: spec.unit, pages: [rows[1], a.pages[2]] }),
  )
  assert.deepEqual(b.pages, rows)
  assert.equal(b.reference.digest, sha(rows.map(sha)))
  assert.notEqual(a.reference.digest, b.reference.digest)
  assert.equal(a.pages[1].values[6], 1e-10)
  rows[1].values.fill(0)
  assert.equal(b.pages[1].values[6], 15)
  assert.equal(take(b.summary(0, rows[1].index)).min, -7.5)
  assert.equal(a.pages[3], b.pages[3])
})

test('04 numeric copies reject accessors, holes, hidden keys, cycles and symbols without running user code', () => {
  let calls = 0
  const values = () => Array<number>(8).fill(1)
  const sparse = values()
  delete sparse[2]
  const cyclic: unknown[] = []
  cyclic.push(cyclic)
  for (const bad of [
    Object.defineProperty(values(), 2, {
      enumerable: true,
      get() {
        calls++
        return 1
      },
    }),
    Object.defineProperty(values(), 4, { enumerable: false, value: 1 }),
    Object.assign(values(), { [Symbol('extra')]: 1 }),
    Object.assign(sparse, { extra: 1 }),
    Object.assign(values(), { more: 1 }),
    [...values().slice(1), NaN],
    cyclic,
  ]) {
    assert.equal(observe(bad).ok, false)
    assert.equal(field.tiles(spec, [{ index: origin, values: bad as number[] }]).ok, false)
  }
  assert.equal(calls, 0)
  const x = [-0, 2, 3]
  const read = take(observe([x, x, { b: 1, a: 0 }]))
  x.fill(42)
  const copy = read.values.dust as unknown[]
  assert.deepEqual(copy, [[0, 2, 3], [0, 2, 3], { a: 0, b: 1 }])
  assert.notEqual(copy[0], copy[1])
  assert.ok(Object.isFrozen(copy) && copy.every(Object.isFrozen))
  assert.deepEqual(Object.keys(copy[2] as object), ['a', 'b'])
  read.release()
})

test('04 mass coefficients and direct extinction preserve double products until voxel conversion', () => {
  const bind = representation.prepareMedium('dust', 'visible')
  const grid = { origin, cellM: 1, band: 'visible', size: [2, 1, 1], values: [0.100000004, 0.35] }
  for (const details of [
    { unit: '1/m' },
    { unit: 'kg/m^3', coefficient: 0 },
    { unit: 'kg/m^3', coefficient: 1.37 },
  ]) {
    const read = take(observe({ ...grid, ...details }))
    const medium = bind(read)
    const expected = grid.values.map((x) => Math.fround(x * (details.coefficient ?? 1)))
    const data = medium.sampled().volume!.block
    assert.deepEqual([...data.density], expected)
    assert.deepEqual(
      [...data.states],
      expected.map((x) => Number(x > 0)),
    )
    assert.equal(medium.image(1, 1)[0], Math.exp(-expected[0] - expected[1]))
    assert.deepEqual(read.values.dust, { ...grid, ...details })
    read.release()
    assert.throws(() => medium.image(1, 1))
  }
  for (const values of [[1, -0.1], [1, '0.2'], [1, null], [1, {}], [1, true], [1]]) {
    const read = take(observe({ ...grid, unit: 'kg/m^3', coefficient: 0, values }))
    assert.throws(() => bind(read).image(1, 1))
    read.release()
  }
})

test('04 two workers retain old outputs, offsets and row moments across sign, size and lane changes', async () => {
  const pool = cpu.nodeCpuPool(2, new URL('./worker.ts', import.meta.url))
  const session = take(field.partition(pool, 2, 256))
  const retained: { value: Float64Array; expected: Float64Array }[] = []
  try {
    for (const [rev, width] of [1, 3, 7, 7, 1, 5, 2, 8, 8].entries()) {
      const velocity = [0, -1, 1, -0.23, 0.7, 0.12, -0.98, 0.04, -0.9][rev]
      const src = new Float64Array(width * 5 + 4).subarray(2, -2)
      for (let i = 0; i < src.length; i++) src[i] = (i + rev + 1) / 29
      const expected = Float64Array.from(src, (v, i) => {
        const neighbor = i - (i % width) + (((i % width) + (velocity >= 0 ? -1 : 1) + width) % width)
        return v * (1 - Math.abs(velocity)) + src[neighbor] * Math.abs(velocity)
      })
      const task = session.step(src, width, velocity, rev)
      src.fill(91)
      const r = take(await task)
      assert.deepEqual([r.workers, r.fallbacks, r.revision], [2, 0, rev])
      assert.ok(r.transferBytes > 2 * src.byteLength)
      retained.push({ value: r.output, expected })
      for (const { value, expected } of retained) assert.deepEqual(value, expected)
    }
  } finally {
    await session.close()
    await pool.close()
  }
  for (const { value, expected } of retained) assert.deepEqual(value, expected)
})

test('04 malformed replies fall back for only the affected rows and cannot poison reusable storage', async () => {
  const pool = cpu.nodeCpuPool(2, new URL('./corrupt-worker.ts', import.meta.url))
  const session = take(field.partition(pool, 2, 8))
  try {
    const source = Float64Array.of(9, 2, 3, 4, 1, 2, 3, 4)
    const expected = Float64Array.of(2, 3, 4, 9, 2, 3, 4, 1)
    for (let revision = 0; revision <= 5; revision++) {
      const result = take(await session.step(source, 4, -1, revision))
      const fallbacks = Number(revision > 0 && revision < 5)
      assert.deepEqual([result.workers, result.fallbacks], [2 - fallbacks, fallbacks])
      assert.deepEqual(result.output, expected)
      assert.deepEqual(source, Float64Array.of(9, 2, 3, 4, 1, 2, 3, 4))
    }
  } finally {
    await session.close()
    await pool.close()
  }
})
