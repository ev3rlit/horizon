// Synthetic first hits and independent scheduling oracle. No scene or GPU access.
import assert from 'node:assert/strict'
import { test } from 'node:test'

const range = (length, offset = 0) => Array.from({ length }, (_, i) => i + offset)
const sample = {
  face: 0,
  side: 1,
  material: 7,
  pixel: 0,
  depth: 2,
  angle: 0,
  cut: true,
  alpha: 1,
  errorM: 0.005,
  errorPx: 0.5,
  lag: 0,
}
function group(hits) {
  const groups = []
  for (const h of [...hits].sort((a, b) => a.pixel - b.pixel)) {
    if (
      !Number.isSafeInteger(h.face) ||
      h.face < 0 ||
      !(h.depth > 0 && Number.isFinite(h.depth)) ||
      !h.cut ||
      h.alpha !== 1 ||
      !(h.errorM >= 0 && h.errorM <= 0.005 && h.errorPx >= 0 && h.errorPx <= 0.5) ||
      h.lag !== 0
    )
      continue
    // This test uses coplanar normals specified by an angle in degrees.
    const match = groups.find((g) =>
      g.every(
        (x) =>
          x.face === h.face &&
          x.side === h.side &&
          x.material === h.material &&
          Math.abs(h.depth - x.depth) <= 0.04 &&
          Math.abs(h.angle - x.angle) <= 5,
      ),
    )
    if (match) match.push(h)
    else groups.push([h])
  }
  return groups.map((g) => g.map((h) => h.pixel))
}
test('P0: no bridge across a depth/normal break, no face-zero sentinel, overflow keeps its turn', () => {
  const hits = [
    {},
    { depth: 2.03 },
    { depth: 2.06 },
    { angle: 6 },
    { material: 1 },
    { side: -1 },
    { face: 1 },
    { face: null },
    { depth: Infinity },
    { depth: 0 },
    { alpha: 0 },
    { cut: false },
    { lag: 1 },
    { errorM: 0.00501 },
    { errorPx: 0.501 },
  ].map((change, pixel) => ({ ...sample, ...change, pixel }))
  const groups = group(hits.reverse())
  assert.deepEqual(groups, [[0, 1], [2], [3], [4], [5], [6]])
  const take = (cursor) => groups.slice(cursor, cursor + 4).flat()
  assert.deepEqual(take(0), [0, 1, 2, 3, 4])
  assert.deepEqual(take(4), [5, 6])
  assert.equal(group(range(256).map((pixel) => ({ ...sample, pixel, face: pixel }))).length, 256)
  assert.equal(256 * 4 * 64, 65536)
  assert.equal(256 * 4 * 4 * 3, 12288)
})

const item = (key, order, pixels, cost = 1, view = 'left') => ({ key, order, pixels, cost, view })
// Deliberately put C beyond the legacy prefix of 16.
const candidates = [
  item('A', 0, range(60)),
  item('B', 1, range(60)),
  ...range(14).map((i) => item('F' + String(i).padStart(2, '0'), 2 + i, [90 + i])),
  item('C', 16, range(30, 60)),
]
function rank(input, mode) {
  const work = new Map(),
    covered = new Set(),
    picked = []
  for (const row of input) {
    if (!Number.isFinite(row.cost) || row.cost <= 0) throw Error('unpriced')
    const entry = work.get(row.key) ?? { ...row, area: new Set() }
    assert.equal(entry.cost, row.cost)
    entry.order = Math.min(entry.order, row.order)
    for (const p of row.pixels) entry.area.add(row.view + '/' + p)
    work.set(row.key, entry)
  }
  // Equal deadlines, one unit of potential support per pixel.
  const score = (x) =>
    mode === 'ordered'
      ? -x.order
      : mode === 'sum'
        ? x.area.size
        : [...x.area].filter((p) => !covered.has(p)).length / x.cost
  while (work.size && picked.length < 16) {
    const next = [...work.values()].sort((a, b) => score(b) - score(a) || (a.key < b.key ? -1 : 1))[0]
    picked.push(next.key)
    work.delete(next.key)
    for (const p of next.area) covered.add(p)
  }
  return { picked, area: covered.size }
}
test('P1: same inventory, different orders, repeatable ties, one job per address', () => {
  const expected = rank(candidates, 'uncovered')
  assert.deepEqual(expected.picked.slice(0, 2), ['A', 'C'])
  assert.equal(expected.picked.length, 16)
  assert.equal(expected.area, 104)
  assert.deepEqual(rank([...candidates].reverse(), 'uncovered'), expected)
  assert.equal(rank(candidates, 'ordered').area, 74)
  assert.equal(rank(candidates, 'sum').area, 103)
  assert.equal(rank([...candidates, item('C', 16, range(30, 60), 1, 'right')], 'uncovered').area, 134)
  const slow = item('D', 20, range(61), 10)
  assert.equal(rank([...candidates, slow], 'uncovered').picked[0], 'A')
  for (const cost of [0, NaN, Infinity])
    assert.throws(() => rank([{ ...slow, cost }], 'uncovered'), /unpriced/)
})

const anchor = {
  world: 1,
  generation: 1,
  origin: 4,
  basis: 'metres',
  placement: 14,
  chart: 3,
  patch: 'stable',
  side: 1,
  level: 0,
  u: -1,
  v: 2,
  spacing: 2,
  clearance: 1,
  clearPath: true,
  withinPatch: true,
  normalDot: 1,
  driftM: 0.005,
  edgePx: 0.5,
  materialMatch: true,
}
function place(a) {
  const offset = Math.min(a.spacing / 8, a.clearance / 4)
  if (
    !Number.isFinite(offset) ||
    offset < 0.02 ||
    !a.clearPath ||
    !a.withinPatch ||
    !a.materialMatch ||
    !(a.normalDot >= Math.cos(Math.PI / 36)) ||
    !(a.driftM >= 0 && a.driftM <= 0.005 && a.edgePx >= 0 && a.edgePx <= 0.5)
  )
    return null
  const { world, generation, origin, basis, placement, patch, side, chart, level, u, v } = a
  return {
    address: [world, generation, origin, basis, placement, patch, side, chart, level, u, v],
    offset,
  }
}
test('P2: world address survives a certified LOD swap, not a side or origin change', () => {
  const result = place(anchor)
  assert.equal(result.offset, 0.25)
  assert.equal(place({ ...anchor, clearance: 0.08 }).offset, 0.02)
  assert.deepEqual(result, place({ ...anchor, view: 2, slot: 15, temporaryFace: 1234 }))
  for (const change of [
    { origin: 5 },
    { side: -1 },
    { patch: 'split' },
    { generation: 2 },
    { chart: 4 },
    { placement: 15 },
  ]) {
    assert.notDeepEqual(place({ ...anchor, ...change }).address, result.address)
  }
  for (const change of [
    { clearance: 0.02 },
    { clearance: undefined },
    { clearPath: false },
    { withinPatch: false },
    { materialMatch: false },
    { normalDot: -1 },
    { driftM: 0.0051 },
    { edgePx: 0.51 },
  ]) {
    assert.equal(place({ ...anchor, ...change }), null)
  }
})
