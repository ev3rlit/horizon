import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as radiance from '@everlight/rendering/radiance'

const identity = { unit: 'W/(m^2*sr)', band: 'red', leafSize: 4 } as const
const count = 12
const source = (i: number): radiance.BandElement => ({
  position: [i, 0, 0],
  normal: i % 2 ? [0, 0, 1] : [1, 0, 0],
  area: 2,
  radiance: 1 + i,
})
const profile = 'live/eye'
const cost = (n: number, stageBytes: number, patchMs = 4, replaceMs = 1): radiance.EditCosts => ({
  profile,
  stageBytes,
  sample: { profile, affected: n, count, patchMs, replaceMs },
})
const make = () => radiance.bandHierarchy(count, source, identity)
test('A publication plan uses the measured workload and staging limit before reading changed rows', () => {
  const h = make()
  const choice = cost(3, h.bytes)
  assert.deepEqual(h.planEdit(3, choice), { method: 'replace', baseRevision: 0 })
  for (const costs of [
    undefined,
    { ...choice, profile: 'other' },
    { ...choice, sample: { ...choice.sample, count: count - 1 } },
    cost(2, h.bytes),
    cost(3, h.bytes, 1, 1),
    cost(3, h.bytes, 1, 2),
    cost(3, h.bytes - 1),
    cost(3, 240),
  ])
    assert.equal(h.planEdit(3, costs).method, 'patch')
  assert.equal(h.planEdit(0, cost(0, 0)).method, 'patch')
  assert.equal(h.planEdit(count, cost(count, h.bytes, 0, 1)).method, 'patch')
  assert.equal(h.revision(), 0)
  assert.deepEqual(h.sample(2), source(2))
})
test('Unrepresentable counts, invalid costs and insufficient capacity do not publish or invalidate residency', () => {
  const h = make(),
    view = h.residency()
  view.prepare({ strategy: 'clipmap', eye: [0, 0, 0], radius: 32 })
  const before = view.query()
  for (const n of [-1, 2.1, NaN, Infinity, count + 1])
    assert.throws(() => h.planEdit(n), { name: 'EngineFault', path: ['hierarchy', 'affected'] })
  assert.throws(() => h.planEdit(3, cost(3, 239)), {
    name: 'EngineFault',
    path: ['hierarchy', 'capacity'],
  })
  for (const costs of [
    cost(3, -1),
    cost(3, Infinity),
    cost(3, 10000, NaN),
    cost(3, 10000, -1),
    cost(3, 10000, 0, Infinity),
    { ...cost(3, 10000), profile: '' },
  ])
    assert.throws(() => h.planEdit(3, costs), { name: 'EngineFault', path: ['hierarchy', 'profile'] })
  assert.deepEqual(view.query(), before)
  assert.equal(h.revision(), 0)
})
test('Only the selected source is materialized and both directions, irradiance and existing views agree', () => {
  const moved = (i: number) =>
    i >= 3 ? source(i) : { ...source(i), radiance: i, position: [i, 0, 1] as const }
  const oracle = radiance.bandHierarchy(count, moved, identity)
  for (const method of ['patch', 'replace'] as const) {
    const h = make(),
      view = h.residency()
    const policy = { strategy: 'clipmap', eye: [0, 0, 0], radius: 32 } as const
    view.prepare(policy)
    const plan = h.planEdit(3, cost(3, h.bytes, method === 'patch' ? 0 : 2))
    let calls = 0
    function read(i: number) {
      calls++
      return moved(i)
    }
    assert.equal(plan.method, method)
    const result =
      plan.method === 'patch'
        ? h.update(
            Array.from({ length: 3 }, (_, index) => ({ index, ...read(index) })),
            plan.baseRevision,
          )
        : h.replace(read, plan.baseRevision)
    assert.equal(calls, method === 'patch' ? 3 : count)
    assert.equal(result.revision, 1)
    assert.throws(() => view.query())
    view.prepare(policy)
    for (const q of [
      { direction: [0, 0, 1] },
      { direction: [1, 0, 0] },
      { receiver: { position: [20, 0, 4], normal: [-1, 0, -1] } },
    ] as const) {
      const expected = oracle.query({ ...q, mode: 'full' })
      const answer = view.query(q)
      assert.equal(answer.status, 'ready')
      assert.equal(answer.unit, expected.unit)
      assert.equal(answer.band, expected.band)
      assert(Math.abs(answer.value - expected.value) < 1e-9)
    }
    assert.throws(() => h.replace(source, plan.baseRevision))
    assert.throws(() => h.update([{ index: 0, radiance: 42 }], plan.baseRevision))
    assert.equal(h.revision(), 1)
  }
})
test('A profile evaluated against a retired hierarchy cannot describe its successor', () => {
  const h = make()
  const costs = cost(2, h.bytes)
  assert.throws(
    () =>
      h.planEdit(2, {
        ...costs,
        get sample() {
          h.update([{ index: 0, radiance: 0 }])
          return costs.sample
        },
      }),
    { name: 'EngineFault', path: ['hierarchy', 'stale'] },
  )
  assert.equal(h.revision(), 1)
  assert.equal(h.sample(0).radiance, 0)
})
