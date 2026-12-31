// Scalar reference in lx, repeated per linear RGB channel by the future device test.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
const saved = (path) =>
  JSON.parse(readFileSync(new URL('../../evidence/01/' + path + '.json', import.meta.url)))
const near = (a, b) => assert(Math.abs(a - b) < 1e-10)
const sample = (E, change = {}) => ({
  E,
  valid: 16,
  committed: true,
  sameSide: true,
  current: true,
  clear: true,
  ...change,
})
const usable = (x) =>
  x?.valid === 16 &&
  x.committed &&
  x.current &&
  x.sameSide &&
  x.clear &&
  Number.isFinite(x.E) &&
  x.E >= 0

function recover(sectors, u = 0.5, v = 0.5) {
  assert.equal(sectors.length, 4)
  const b = [(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v]
  let c = 0,
    energy = 0
  for (const [i, chain] of sectors.entries()) {
    // Finest first. Each coarser candidate is certified for this sector only.
    const first = chain.find(usable)
    if (first) {
      c += b[i]
      energy += b[i] * first.E
    }
  }
  return [c ? energy / c : 0, c]
}
const mix = (screen, h, sky, [E, c]) => screen * h + (1 - h) * ((1 - c) * sky + c * E)
test('P3: an absent share stays in the denominator and a child replaces only its own parent', () => {
  const partial = [[sample(4)], [sample(8)], [], []]
  const filled = [[sample(4), sample(99)], [sample(8)], [sample(12)], []]
  assert.deepEqual(recover([[], [], [], []]), [0, 0])
  assert.deepEqual(recover(partial), [6, 0.5])
  assert.deepEqual(recover(partial, 0.25, 0.75), [5, 0.25])
  assert.deepEqual(recover(filled), [8, 0.75])
  assert.deepEqual(recover(Array.from({ length: 4 }, () => [sample(0)])), [0, 1])
  for (const change of [
    { committed: false },
    { valid: 15 },
    { current: false },
    { sameSide: false },
    { clear: false },
    { E: NaN },
  ]) {
    assert.deepEqual(recover([...partial.slice(0, 3), [sample(12, change)]]), [6, 0.5])
  }
  assert.equal(mix(20, 0.25, 2, recover(filled)), 9.875)
  assert.equal(mix(20, 1, 2, [8, 0.75]), 20)
  assert.equal(mix(20, 0, 2, [0, 1]), 0)
  assert.equal(mix(20, 0, 2, [0, 0]), 2)
})
test('P2/P3: one 16-address ledger, then two reconstructions of exactly the same moved rows', () => {
  // Plane z=1.6, normal +Z, observer at (4,4,1.6), s=2. Each corner has a fixed synthetic lx value.
  const ledger = Array.from({ length: 16 }, (_, i) => ({
    i,
    x: 1 + 2 * (i % 4),
    y: 1 + 2 * Math.floor(i / 4),
    E: i + 1,
  }))
  const capture = (z) => Object.freeze(ledger.map((row) => Object.freeze({ ...row, z })))
  const grid = capture(1),
    moved = capture(1.85)
  const stripZ = (rows) => rows.map(({ z, ...rest }) => rest)
  assert.deepEqual(stripZ(grid), stripZ(moved))
  function trilinear(rows) {
    const basis = (delta) => Math.max(0, 1 - Math.abs(delta) / 2)
    let c = 0,
      energy = 0
    for (const { x, y, z, E } of rows) {
      if (1.6 - z > 0.02) continue
      const w = basis(4 - x) * basis(4 - y) * basis(1.6 - z)
      c += w
      energy += w * E
    }
    return [c ? energy / c : 0, c]
  }
  assert.deepEqual(trilinear(grid), [0, 0])
  assert.deepEqual(trilinear(moved), [8.5, 0.875])
  const corners = moved.filter((row) => Math.abs(4 - row.x) === 1 && Math.abs(4 - row.y) === 1)
  assert.deepEqual(
    corners.map((row) => row.i),
    [5, 6, 9, 10],
  )
  assert.deepEqual(recover(corners.map((row) => [sample(row.E)])), [8.5, 1])
})
test('P3: replay the two finest-level drops and protect disjoint parent support', () => {
  const [tower, basin] = saved('lattice').frames
  assert.equal(basin.prefix8.atLeast08, 193)
  assert.equal(basin.selections.base.atLeast08, 0)
  for (const [old, xy, before, after] of [
    [basin.from8to16.example, [1293, 457], 0.805108, 0.084095],
    [tower.from16to32.example, [501, 1382], 0.800597, 0.25562],
  ]) {
    assert.deepEqual(old.xy, xy)
    assert.deepEqual(
      [old.beforeByLevel, old.afterByLevel].map((a) => a.find((x) => x > 0)),
      [before, after],
    )
  }
  // Not a prediction for either scene. Check all parent/child coverage masks.
  for (let parent = 0; parent < 16; parent++)
    for (let child = 0; child < 16; child++) {
      const chain = Array.from({ length: 4 }, (_, i) => [
        sample(4, { current: !!(child & (1 << i)) }),
        sample(8, { current: !!(parent & (1 << i)) }),
      ])
      const [E, c] = recover(chain)
      const bits = (n) => n.toString(2).split('1').length - 1
      assert.equal(c, bits(parent | child) / 4)
      near(E * c, bits(child) + 2 * bits(parent & ~child))
    }
})
test('P3/P4: previously recorded zero diffuse support can still change reflected light', () => {
  for (const [id, n] of [
    ['webgpu-tower', 16510],
    ['webgl2-tower', 24958],
    ['webgpu-basin', 36361],
    ['webgl2-basin', 36361],
  ]) {
    const split = saved('split/' + id)
    assert.equal(split.stable, true)
    assert.deepEqual(split.columns, ['both-none', 'reflection-none', 'diffuse-none', 'both-reflection'])
    assert.deepEqual(split.groups.zero, [n, n, 0, 0])
  }
})
test('P4: cosine-convolved SH, 2% relative and 0.02 absolute limits', () => {
  const kernel = (x) => 1 / 4 + x / 2 + (5 / 32) * (3 * x * x - 1)
  assert.deepEqual([1, 0, -1].map(kernel), [1.0625, 0.09375, 0.0625])
  let sphere = 0,
    integral = 0
  for (let i = 0; i < 16; i++)
    for (let j = 0; j < 16; j++) {
      const u = (2 * i + 1) / 16 - 1,
        v = (2 * j + 1) / 16 - 1,
        z = 1 / Math.hypot(1, u, v),
        w = (4 * z ** 3) / 256
      for (const t of [z, -z, u * z, -u * z, v * z, -v * z]) {
        sphere += w
        integral += w * kernel(t)
      }
    }
  for (const L of [0.1, 1, 20]) near((L * 4 * Math.PI * integral) / sphere, Math.PI * L)
  const compare = (error, limit) => Number.isFinite(error) && Math.abs(error) <= limit
  for (const scale of [1, 1.0625]) {
    assert(compare(0.02 * scale, 0.02 * scale))
    assert(!compare(0.02001 * scale, 0.02 * scale))
  }
})
test('P4: a direction bin never overrules an unproven path or a missing sample', () => {
  const allowed = ({
    distance = 0.9,
    mean = 1,
    second = 1.04,
    count = 16,
    open = 0,
    clear = true,
    mode = 'moments',
  } = {}) => {
    if (!clear || count !== 16 || open < 0 || open > count || !(distance >= 0 && distance <= 128))
      return false
    if (open === count || distance <= mean + 0.02) return true
    const variance = Math.max(second - mean ** 2, 0.0004)
    return mode === 'moments' && variance / (variance + (distance - mean) ** 2) >= 0.95
  }
  assert(allowed({ mode: 'distance', distance: 1.02 }))
  assert(!allowed({ mode: 'distance', distance: 1.021 }))
  assert(allowed({ distance: 1.045 }))
  assert(!allowed({ distance: 1.046 }))
  assert(!allowed({ count: 15 }))
  assert(!allowed({ clear: false, open: 16 }))
  assert(!allowed({ distance: 128.01, open: 16 }))
})
test('P4: thin-wall on/off difference requires a detectable open signal', () => {
  const passes = (light, blocked, noise) => (light <= noise ? 'unknown' : blocked <= 0.05 * light)
  assert.equal(passes(1, 0.05, 0), true)
  assert.equal(passes(1, 0.050001, 0), false)
  assert.equal(passes(1, 0, 1), 'unknown')
  for (const api of ['webgpu', 'webgl2'])
    for (const mode of ['moments', 'distance']) {
      const { light, blocked, noise } = saved('chamber/' + api + '-' + mode).result
      assert.equal(passes(light, blocked, noise), true)
      assert.equal(Number(light.toFixed(6)), 1.547122)
      assert.equal(Number(blocked.toFixed(8)), mode === 'moments' ? 0.00124323 : 0)
    }
})
