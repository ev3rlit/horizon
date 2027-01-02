import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as field from 'everlight-engine/field'
import {
  bandHierarchy,
  tiledBandPass,
  type TiledBandOptions,
  visibilityFrom,
  type BandElement,
  type HierarchyQuery,
  type TilePolicy,
} from '@everlight/rendering/radiance'
import { tiledBandHierarchy } from '../../src/radiance/scale'

const options = { band: 'visible.500-600nm.v1', unit: 'W/(m^2*sr)' } as const
const count = 131072
const source = (i: number): BandElement => ({ position: [i, 0, 0], area: 1, radiance: (i % 7) + 1 })
const receiver = { position: [0, 0, 4], normal: [0, 0, -1] } as const
const scope = { id: 'facade', generation: 7 }
const origin = [0, 0, 0] as const
const spec = {
  scope,
  revision: 5,
  at: 8,
  originRevision: 0,
  origin,
  counts: [16, 4, 4],
  side: 8,
  cellM: 1,
  unit: options.unit,
  missing: 'unknown',
} as const
function grid() {
  const values = Array.from({ length: 512 }, (_, i) => 1 + (i % 7))
  const result = field.tiles(
    spec,
    Array.from({ length: 256 }, (_, i) => ({
      index: [i % 16, Math.floor(i / 16) % 4, Math.floor(i / 64)] as const,
      values,
    })),
  )
  assert(result.ok)
  return result.value
}
const geometry = (_id: number, position: readonly [number, number, number]) => ({ position, area: 1 })
const sparse = (x: number): TilePolicy => ({
  strategy: 'sparse',
  regions: [{ minimum: [x, -1, -1], maximum: [x + 8, 8, 8] }],
})
function close(x: number, y: number, eps = 0) {
  assert.ok(Math.abs(x - y) <= eps + 1e-10, JSON.stringify({ x, y, eps }))
}
test('P1 radiometry uses only radiant area moments and centre quadrature', () => {
  const t = bandHierarchy(1, () => ({ position: [0, 0, 0], area: 2, radiance: 8 }), options)
  const mean = t.query(),
    direction = t.query({ direction: [0, 0, 1] }),
    wall = t.query({ receiver })
  assert.deepEqual(
    [mean.value, mean.unit, direction.value, direction.unit, wall.value, wall.unit],
    [8, options.unit, 16, 'W/sr', 1, 'W/m^2'],
  )
  assert.equal(t.query({ direction: [0, 0, -1] }).value, 0)
  assert.throws(() => bandHierarchy(1, source, { ...options, unit: 'cd/m2' as typeof options.unit }))
  assert.throws(() => t.update([{ index: 0, luminance: 7 } as { index: number }]))
  assert.throws(() => t.update([{ index: 0, radiance: -1 }]))
  assert.equal(t.revision(), 0)
  assert.throws(() => t.update([{ index: 0, radiance: 1 }], 1))
  assert.equal(t.sample(0).radiance, 8)
})

test('P1 certified cut over 131072 centres, blocked ranges and error refinement', (t) => {
  const h = bandHierarchy(count, source, options)
  const visibility = visibilityFrom(receiver.position, [{ minimum: [4, -1, 2], maximum: [257, 1, 2] }])
  for (const q of [
    { direction: [0, 0, 1] as const },
    { receiver, tolerance: 0.005 },
    { from: 13, to: count - 13 },
  ]) {
    const tree = h.query({ ...q, visibility, trace: true }),
      full = h.query({ ...q, visibility, mode: 'full' })
    assert.equal(tree.status, 'ready')
    assert(tree.skipped > 100000)
    close(tree.value, full.value, tree.error)
    assert(tree.error <= (q.tolerance ?? 0))
    const ranges = tree.ranges.sort((a, b) => a.from - b.from)
    assert.equal(
      ranges.reduce((total, r) => total + r.to - r.from, 0),
      tree.skipped,
    )
    for (let i = 1; i < ranges.length; i++) assert(ranges[i - 1].to <= ranges[i].from)
    assert.equal(tree.skipped + tree.evaluated, tree.count)
    t.diagnostic(
      JSON.stringify({
        unit: tree.unit,
        evaluated: tree.evaluated,
        skipped: tree.skipped,
        ranges,
        observed: Math.abs(tree.value - full.value),
        bound: tree.error,
      }),
    )
  }
  const q: HierarchyQuery = { visibility: ({ from, to }) => (to - from === 1 ? from % 2 : null) }
  const worst = h.query(q)
  assert.equal(worst.evaluated, count)
  const short = h.query({ ...q, maxVisits: 2 })
  assert.equal(short.status, 'unresolved')
  assert.equal(short.skipped, 0)
  const profile = 'uneven'
  const auto = h.query({
    ...q,
    mode: 'auto',
    costs: {
      profile,
      full: { profile, cpuMs: 3, gpuMs: 0, setupMs: 0 },
      tree: { profile, cpuMs: 9, gpuMs: 0, setupMs: 0 },
    },
  })
  assert.equal(auto.mode, 'full')
  assert.equal(auto.value, worst.value)
})

test('P1/P3 use changed Field pages, reject stale publications, reenter a moved view and handle blackout', (t) => {
  const initial = grid()
  const h = tiledBandHierarchy(initial, options.band, geometry)
  const view = h.residency(),
    other = h.residency()
  assert.equal(h.count, count)
  const first = view.prepare(sparse(0))
  assert.equal(first.elements, 512)
  assert.equal(view.prepare(sparse(0)).incoming, 0)
  assert.equal(other.prepare(sparse(120)).elements, 512)
  assert.throws(() => view.prepare(sparse(120), first.bytes))
  assert.equal(view.query({ from: 1, to: 3 }).value, 2.5)
  assert.equal(other.query({ from: 1, to: 3 }).reason, 'residency')
  const page = initial.page(origin)
  assert(page.ok)
  const changed = h.edit({
    scope,
    unit: options.unit,
    baseRevision: 5,
    at: 9,
    pages: [
      {
        index: [0, 0, 0],
        values: page.value.values.map((x, i) => (i === 16 ? 0 : x)),
      },
    ],
  })
  assert.equal(changed.fieldWork.cells, 1)
  assert.equal(changed.work.evaluated, 32)
  assert.throws(() => view.query())
  assert.throws(() => other.query())
  const refresh = view.prepare(sparse(0))
  assert(refresh.incoming < first.bytes)
  assert.equal(view.query({ from: 16, to: 17 }).value, 0)
  const jump = view.prepare(sparse(120))
  assert.equal(view.query({ from: 16, to: 17 }).reason, 'residency')
  const off = h.edit({
    scope,
    unit: options.unit,
    baseRevision: 6,
    at: 10,
    pages: [{ index: origin, values: Array(512).fill(0) }],
  })
  assert.equal(off.work.changed, 511)
  const back = view.prepare(sparse(0))
  assert(back.incoming > 0)
  assert.equal(view.query({ from: 0, to: 512 }).value, 0)
  assert.throws(() => h.edit({ scope, unit: options.unit, baseRevision: 6, at: 11, pages: [] }))
  assert.throws(() =>
    h.edit({
      scope,
      unit: options.unit,
      baseRevision: 7,
      at: 11,
      pages: [{ index: origin, values: Array(512).fill(-1) }],
    }),
  )
  assert.equal(h.field.spec.revision, 7)
  const on = h.edit({
    scope,
    unit: options.unit,
    baseRevision: 7,
    at: 11,
    pages: [{ index: origin, values: Array(512).fill(6) }],
  })
  assert.equal(on.work.changed, 512)
  view.prepare(sparse(0))
  assert.equal(view.query({ from: 0, to: 512 }).value, 6)
  assert.equal(h.query().value, h.query({ mode: 'full' }).value)
  h.edit({ scope, unit: options.unit, baseRevision: 8, at: 12, pages: [] })
  assert.throws(() => view.query())
  assert.equal(h.query().spec.at, 12)
  t.diagnostic(
    JSON.stringify({ first, refresh, jump, back, partial: changed.work, off: off.work, on: on.work }),
  )
})

test('P3 rebase of a Field and eye-following pages invalidate previous paths', () => {
  const tiles = field.tiles({ ...spec, counts: [1, 1, 1], side: 1 }, [{ index: origin, values: [4] }])
  assert(tiles.ok)
  const h = tiledBandHierarchy(tiles.value, options.band, geometry)
  const view = h.residency()
  const policy = { strategy: 'clipmap', eye: origin, radius: 10 } as const
  view.prepare(policy)
  const before = view.query({ receiver })
  h.edit({ scope, at: 9, baseRevision: 5, unit: options.unit, origin: [0, 0, 5], pages: [] })
  assert.throws(() => view.query())
  view.prepare(policy)
  const after = view.query({ receiver })
  assert(before.value > 0)
  assert.equal(after.value, 0)
  assert.equal(after.spec.originRevision, 1)
  const wrong = field.tiles({ ...tiles.value.spec, unit: 'W/m^2' }, tiles.value.pages)
  assert(wrong.ok)
  assert.throws(() => tiledBandHierarchy(wrong.value, options.band, geometry))
})

test('P4 full rewrite policy uses matching workload costs, invalidates every view and preserves failed edits', () => {
  const small = field.tiles({ ...spec, counts: [1, 1, 1], side: 2 }, [
    { index: origin, values: Array(8).fill(2) },
  ])
  assert(small.ok)
  const table = tiledBandHierarchy(small.value, options.band, geometry)
  const view = table.residency()
  view.prepare(sparse(0))
  const edit = {
    scope,
    baseRevision: 5,
    unit: options.unit,
    at: 9,
    pages: [{ index: origin, values: Array(8).fill(0) }],
  }
  const sample = { profile: 'desktop', count: 8, affected: 8, patchMs: 4, replaceMs: 1 }
  const costs = { profile: 'desktop', stageBytes: table.bytes, sample }
  assert.throws(() => table.edit(edit, { ...costs, stageBytes: 0 }))
  assert.throws(() =>
    table.edit({ ...edit, pages: [{ index: origin, values: Array(8).fill(-1) }] }, costs),
  )
  assert.equal(view.query().value, 2)
  assert.equal(table.edit(edit, costs).method, 'replace')
  assert.throws(() => view.query())
  assert.equal(view.prepare(sparse(0)).reused, 0)
  assert.equal(view.query().value, 0)
  const back = { ...edit, baseRevision: 6, at: 10, pages: [{ index: origin, values: Array(8).fill(2) }] }
  assert.equal(table.edit(back, { ...costs, profile: 'different' }).method, 'patch')
  assert.equal(table.query().value, 2)
})

test('P1 do not report a tentative or partial cut as skipped when the answer is unavailable', () => {
  const h = bandHierarchy(32, source, options)
  const request = { visibility: () => null, trace: true, maxVisits: 1 }
  const scarce = h.residency()
  scarce.prepare({ strategy: 'sparse', regions: [] })
  for (const r of [h.query(request), scarce.query(request), h.query({ ...request, from: 1, to: 4 })]) {
    assert.equal(r.status, 'unresolved')
    assert.equal(r.skipped, 0)
    assert.equal(r.groups, 0)
    assert.deepEqual(r.ranges, [])
  }
  const coarsened = h.query({ ...request, tolerance: 10 })
  assert.equal(coarsened.status, 'ready')
  assert.equal(coarsened.skipped, 32)
  assert.equal(coarsened.groups, 1)
  assert.deepEqual(coarsened.ranges, [{ from: 0, to: 32 }])
})

test('P4 reentrant clock-only commits cannot overtake a geometry patch or replacement', () => {
  const one = field.tiles({ ...spec, counts: [1, 1, 1], side: 1 }, [{ index: origin, values: [1] }])
  assert(one.ok)
  for (const method of ['replace', 'patch']) {
    let reenter: (() => void) | undefined
    const h = tiledBandHierarchy(one.value, options.band, (id, p) => {
      reenter?.()
      return geometry(id, p)
    })
    const view = h.residency()
    view.prepare(sparse(0))
    const update = {
      scope,
      baseRevision: 5,
      unit: options.unit,
      at: 9,
      origin: [1, 0, 0] as const,
      pages: [{ index: origin, values: [2] }],
    }
    const costs = {
      profile: 'p',
      stageBytes: h.bytes,
      sample: {
        profile: 'p',
        count: 1,
        affected: 1,
        patchMs: method === 'replace' ? 2 : 0,
        replaceMs: 1,
      },
    }
    reenter = () => h.edit({ scope, baseRevision: 5, unit: options.unit, at: 10, pages: [] })
    assert.throws(() => h.edit(update, costs))
    assert.equal(h.field, one.value)
    assert.equal(view.query().value, 1)
    reenter = undefined
    assert.equal(h.edit(update, costs).method, method)
    assert.equal(h.field.spec.at, 9)
    assert.equal(h.query().value, 2)
  }
})

test('P4 tile passes choose only measured device routes fitting cold transfer, timings and padded storage', () => {
  const field = grid()
  const profile = 'metal.fullhd.8cubed'
  const costs = {
    profile,
    full: { profile, cpuMs: 2, gpuMs: 0.5, setupMs: 0 },
    tree: { profile, cpuMs: 1, gpuMs: 1, setupMs: 0 },
  }
  const auto = { mode: 'auto', costs, budget: { deviceBytes: 528400 } } as const
  const prepare = (budget: Extract<TiledBandOptions, { mode: 'auto' }>['budget']) =>
    tiledBandPass(field, options.band, { ...auto, budget })
  assert.equal(prepare(auto.budget).mode, 'full')
  assert.equal(prepare({ ...auto.budget, bottleneck: 'cpuMs' }).mode, 'summaries')
  assert.equal(prepare({ ...auto.budget, uploadBytes: 2048 }).mode, 'summaries')
  assert.equal(prepare({ ...auto.budget, hostBytes: 2048 }).mode, 'summaries')
  assert.equal(prepare({ deviceBytes: 2064 }).bytes, 2064)
  assert.throws(() => prepare({ deviceBytes: 2063 }))
  assert.throws(() => prepare({ ...auto.budget, gpuMs: 0.25 }))
  assert.throws(() =>
    tiledBandPass(field, options.band, { ...auto, costs: { ...costs, profile: 'another device' } }),
  )
})
