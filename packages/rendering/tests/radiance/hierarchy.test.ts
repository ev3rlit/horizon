import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as radiance from '@everlight/rendering/radiance'

const windows = (i: number): radiance.HierarchySample => ({
  area: 0.75 + (i % 5),
  position: [i % 8, Math.floor(i / 8), 0.01 * (i % 3)],
  luminance: [i % 7, i % 13, 12 / (1 + i)],
  normal: [((i % 3) - 1) * 0.1, 0, 1],
})
const close = (a: number, b: number, delta = 0) =>
  assert(
    Math.abs(a - b) <= delta + 1e-10 * Math.max(1, Math.abs(a), Math.abs(b)),
    JSON.stringify({ a, b, delta }),
  )
const facing = { position: [5, 3, 8], normal: [0, 0, -1] } as const

test('T02: the original projected measure survives every light/occluder mask and every legal binary split', () => {
  for (const size of [1, 2, 3, 4, 8])
    for (let a = 0; a < 16; a++) {
      const t = radiance.hierarchy(
        4,
        (i) => ({ position: [i, 0, 0], area: 1, luminance: a & (1 << i) ? 10 : 0 }),
        { leafSize: size },
      )
      for (let mask = 0; mask < 16; mask++) {
        const q: radiance.HierarchyQuery = {
          visibility: ({ from, to }) => {
            const bits = ((1 << to) - 1) ^ ((1 << from) - 1)
            return (bits & mask) === 0 ? 0 : (bits & mask) === bits ? 1 : null
          },
        }
        const exact = Array.from({ length: 4 }, (_, i) =>
          a & mask & (1 << i) ? 2.5 : 0,
        ).reduce<number>((x, y) => x + y, 0)
        for (const mode of ['full', 'tree'] as const) {
          const result = t.query({ ...q, mode })
          assert.deepEqual(result.value, [exact, exact, exact])
          assert.equal(result.area, 4)
          assert.equal(result.error, 0)
        }
      }
    }
})

test('T03: a dark or blocked source is exact, an unobserved source stays unknown, singular centres do not emit infinity', () => {
  for (const count of [1, 4, 64, 255, 256, 257, 1023, 1024, 1025]) {
    const t = radiance.hierarchy(count, (i) => ({
      position: [i, 0, 0],
      area: 1 / count,
      luminance: 0.125,
    }))
    close(t.query({ direction: [0, 0, 1] }).value[0], 0.125)
    assert.equal(t.query({ visibility: () => 0 }).value[0], 0)
    assert.equal(t.query({ visibility: () => null }).status, 'unresolved')
    assert.equal(t.query({ visibility: () => null, tolerance: 0.1 }).status, 'ready')
  }
  const t = radiance.hierarchy(1, () => ({ position: facing.position, area: 1, luminance: 1 }))
  assert.equal(t.query({ receiver: facing }).reason, 'coincident')
  assert.equal(t.query({ receiver: facing, visibility: () => 0 }).status, 'ready')
  t.update([{ index: 0, luminance: 0 }])
  assert.equal(t.query({ visibility: () => null, receiver: facing }).error, 0)
})

test('T04/T05: elemental receiver formula and global RGB interval bound every subrange, including partial leaves', () => {
  const count = 47
  for (const leafSize of [1, 9, 32]) {
    const t = radiance.hierarchy(count, windows, { leafSize })
    for (let from = 0; from < 47; from += 3)
      for (let to = from + 1; to <= count; to += 5) {
        const view = { from, to, receiver: facing }
        const oracle = [0, 0, 0]
        for (let i = from; i < to; i++) {
          const w = windows(i),
            [x, y, z] = w.position,
            [nx, , nz] = w.normal!
          const d = [5 - x, 3 - y, 8 - z],
            d2 = d[0] ** 2 + d[1] ** 2 + d[2] ** 2
          for (let k = 0; k < 3; k++)
            oracle[k] +=
              ((w.luminance as readonly number[])[k] * w.area * (d[0] * nx + d[2] * nz) * d[2]) /
              Math.hypot(nx, nz) /
              d2 ** 2
        }
        const q = t.query(view)
        q.value.forEach((x, k) => close(x, oracle[k]))
        for (const tol of [0.001, 0.1, 1, 100])
          for (const request of [view, { direction: [0.2, 0.1, 0.8] as const, from, to }]) {
            const r = t.query({ ...request, tolerance: tol }),
              full = t.query({ ...request, mode: 'full' })
            assert.equal(r.status, 'ready')
            assert(r.error <= tol)
            r.value.forEach((x, k) => close(x, full.value[k], r.error))
            r.variance.forEach((x, k) => close(x, full.variance[k]))
            close(r.area, full.area)
            assert.equal(r.active, full.active)
          }
      }
  }
})

test('T05: two local bounds of 0.08 cd cannot both fit 0.1 cd. Budget refusal never leaves a partially resolved parent', () => {
  const t = radiance.hierarchy(4, (i) => ({ position: [i, 0, 0], area: 1, luminance: 4 }), {
    leafSize: 2,
  })
  const query: radiance.HierarchyQuery = {
    direction: [0, 0, 1],
    tolerance: 0.1,
    visibility: ({ from, to }) => (to - from === 1 ? (from % 2 ? 0.22 : 0.2) : [0.2, 0.22]),
  }
  const full = t.query({ ...query, mode: 'full' })
  const answer = t.query(query)
  assert.equal(answer.evaluated, 2)
  close(answer.error, 0.08)
  close(answer.value[0], full.value[0], answer.error)
  const short = t.query({ ...query, maxVisits: 4 })
  assert.equal(short.status, 'unresolved')
  assert.equal(short.visited, 3)
  close(short.error, 0.16)
  close(short.value[0], full.value[0], short.error)
  assert.equal(t.query({ ...query, maxVisits: 0 }).status, 'unresolved')
})

test('T09: input mutations cannot edit the frozen snapshot; a revision change inside a query invalidates the response', () => {
  const source = { position: [0, 0, 0] as [number, number, number], area: 1, luminance: 4 }
  const t = radiance.hierarchy(4, () => source)
  source.luminance = 0
  source.position[0] = 99
  assert.equal(t.query().value[0], 4)
  assert.equal(t.sample(0).position[0], 0)
  assert.throws(() =>
    t.query({
      visibility: () => {
        t.update([{ index: 2, luminance: 0 }])
        return 1
      },
    }),
  )
  assert.equal(t.query().value[0], 3)
  assert.throws(() => t.query({ visibility: () => [1, 0] }))
  assert.throws(() => t.query({ direction: [0, 0, 0] }))
  assert.throws(() => t.query({ receiver: facing, direction: [1, 0, 0] }))
  assert.throws(() => t.query({ from: 3, to: 3 }))
  assert.throws(() =>
    t.update([
      { index: 1, luminance: 99 },
      { index: 1, luminance: 42 },
    ]),
  )
  assert.throws(() =>
    t.update([
      { index: 1, luminance: 99 },
      { index: 2, area: 0 },
    ]),
  )
  assert.equal(t.query().value[0], 3)
})

test('T10: one edit in 100k opens one leaf. Batch movement and power loss match rebuilding the same world.', () => {
  const count = 100000,
    t = radiance.hierarchy(count, windows)
  const edit = t.update([{ index: 73, area: 9, luminance: 0 }])
  assert.equal(edit.evaluated, 32)
  assert.equal(edit.visited, 13)
  assert.equal(edit.stagedBytes, 80)
  const movement = t.update([
    { index: 90, position: [5, 0, 1] },
    { index: 91, luminance: 0 },
  ])
  assert.equal(movement.visited, 13)
  const test = radiance.hierarchy(count, (i) =>
    i === 73
      ? { ...windows(i), area: 9, luminance: 0 }
      : i === 90
        ? { ...windows(i), position: [5, 0, 1] }
        : i === 91
          ? { ...windows(i), luminance: 0 }
          : windows(i),
  )
  for (const q of [{}, { from: 60, to: 105, receiver: facing }, { direction: [0, 0, 1] as const }]) {
    assert.deepEqual(t.query(q).value, test.query(q).value)
    assert.equal(t.query(q).area, test.query(q).area)
  }
  assert.equal(t.query().evaluated, 0)
  assert.equal(t.query().visited, 1)
})

test('T03: moving a box between a receiver and 100k centre samples changes only intersecting paths', () => {
  const n = 100000
  const h = radiance.hierarchy(n, (i) => ({ position: [i - n / 2, 0, 0], luminance: 1, area: 1 }))
  const position = [0, 0, 2] as const
  for (const x of [-n, -2010, 10, 4000]) {
    const box = { minimum: [x, -1, 1], maximum: [x + 2000, 1, 1] } as const
    const visibility = radiance.visibilityFrom(position, [box])
    const q = h.query({ visibility })
    const full = h.query({ mode: 'full', visibility })
    assert.equal(q.status, 'ready')
    assert.equal(q.error, 0)
    assert(q.visibilityTests < 300)
    assert.deepEqual(q.value, full.value)
    assert.equal(q.value[0], x === -n ? 1 : (n - 4001) / n)
    const receiver = { position, normal: [0, 0, -1] } as const
    const lux = h.query({ receiver, visibility, tolerance: 0.05 })
    const exact = h.query({ receiver, visibility, mode: 'full' })
    assert.equal(lux.status, 'ready')
    assert(lux.error <= 0.05)
    close(lux.value[0], exact.value[0], lux.error)
  }
})
