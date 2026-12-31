import { test } from 'node:test'
import assert from 'node:assert/strict'
import { grid, survey } from './basin'
import { banks, connection, vertex, mainChannel } from './flood'
import { autumn, herbCover, herbDay, herbHabitat, waterDay } from './growing-season'
import { guided, duration } from './route'
import { formation, maxSupply } from './succession'

const land = survey()
const f = land.fields
const { A, B } = banks
const initial = f.pixels.slice()
const count = land.population

// Independent reachability at fixed water levels, using just decoded
// heights. In particular this must not use the priority queue's labels.
function verifyWater(stage: number) {
  f.set({ stage })
  const { side } = grid
  const seen = new Uint8Array(side * side)
  const pending = [mainChannel]
  seen[mainChannel] = 1
  for (const k of pending) {
    const x = k % side,
      y = Math.floor(k / side)
    for (const [a, b] of [
      [x - 1, y],
      [x + 1, y],
      [x, y - 1],
      [x, y + 1],
      [x + 1, y - 1],
      [x - 1, y + 1],
    ]) {
      if (a < 0 || a >= side || b < 0 || b >= side) continue
      const q = a + side * b
      if (seen[q]) continue
      const h = (land.map[q * 4] * 256 + land.map[q * 4 + 1]) / 16 - 32
      if (h <= stage) {
        seen[q] = 1
        pending.push(q)
      }
    }
  }
  for (let k = 0; k < seen.length; k++) {
    if (seen[k] !== f.pixels[4 * k + 3] >>> 7) assert.fail('Wrong water connectivity at ' + k)
  }
  return pending.length
}
test('The texture follows all surveyed paths at and between the two spill thresholds', () => {
  for (const open of [false, true]) {
    f.set({ open })
    for (const stage of [0, 5.5625, 5.875, 6, 6.625, 6.6875, 8]) {
      const connected = verifyWater(stage)
      if (stage === 6) assert.equal(connected, open ? 24303 : 24267)
    }
  }
  f.reset()
})

test('Spill paths follow the mesh diagonal and cannot wrap around a row', () => {
  const ridge = [0, 7, 7, 7, 0, 7, 7, 7, 0]
  assert.equal(connection(Float32Array.from(ridge), 3, 0)[4], 7)
  assert.equal(connection(Float32Array.from(ridge.reverse()), 3, 0)[8], 7)
  assert.equal(connection(Float32Array.of(7, 7, 0, 0, 0, 7, 7, 7, 7), 3, 2)[4], 0)
  assert.equal(connection(Float32Array.of(7, 7, 0, 0, 7, 7, 7, 7, 7), 3, 2)[3], 7)
})

test('Opening the spillway connects B at 6 m without moving A or B or advancing time', () => {
  f.set({ stage: 6 })
  assert.equal(f.sample(A).height, 5.5625)
  assert.equal(f.sample(B).height, f.sample(A).height)
  assert.equal(f.sample(A).threshold, 5.5625)
  assert.equal(f.sample(B).threshold, 6.6875)
  assert.equal(f.floor(A.x, A.s), 6)
  assert.equal(f.floor(B.x, B.s), 5.5625)
  assert.equal(f.pixels[4 * vertex(B) + 3] >> 7, 0)
  const before = f.sample(B)
  f.set({ open: true })
  assert.equal(f.sample(B).threshold, 5.875)
  assert.equal(f.sample(B).soil, before.soil)
  assert.equal(f.floor(B.x, B.s), 6)
  assert.equal(f.pixels[4 * vertex(B) + 3] >> 7, 1)
  assert.equal(land.height(B.x, B.s), before.height)
  f.set({ open: false })
  assert.deepEqual(f.sample(B), before)
  f.reset()
  assert.deepEqual(f.pixels, initial)
})

test('Water enters and leaves a column once. Light alone cannot create a seed source', () => {
  for (const flooded of [false, true])
    for (const rain of [0, 2, 40])
      for (const soil of [0, 40, 100]) {
        const b = waterDay(soil, 17, 100, rain, flooded, 0.78, 1.5, 0.6)
        const change = soil + 17 + rain + b.river - b.soil - b.surface - b.runoff - b.loss - b.drainage
        assert.ok(Math.abs(change) < 1e-10)
        assert.ok(b.soil >= 0 && b.soil <= 100 && b.surface <= 24)
      }
  assert.equal(herbDay(0, 0, 1, 1, false), 0)
})

test('Moist understory and grassy slopes remain viable, with gaps at rock, flood and drought', () => {
  const slope = herbHabitat(92, 0.58)
  const shade = herbCover(slope, 0.5, 0.1, false)
  assert.ok(shade > 0.5 && shade < herbCover(slope, 0.5, 0.92, false))
  assert.ok(herbCover(slope, 0.08, 0.1, false) < shade)
  assert.equal(herbCover(slope, 0.8, 0.85, true), 0)
  assert.equal(herbHabitat(92, 1.4), 0)
  assert.equal(herbHabitat(-1, 0.1), 0)
  assert.equal(herbHabitat(750, 0.1), 0)
  assert.ok(herbDay(shade, shade, 0.5, 0.1, false) > herbDay(shade, shade, 0.08, 0.1, false))
})

test('The trail and the meadow landing retain cover after canopy closure and a week of growth', () => {
  const cover = (id: number) => {
    const pose = guided(land, id, id === 8 ? duration : 0)
    let n = 0,
      total = 0
    for (let i = -4; i <= 4; i++)
      for (let j = -4; j <= 4; j++) {
        const at = { x: pose.x + i * grid.pitch, s: pose.s + j * grid.pitch }
        const site = f.sample(at)
        if (site.height <= 0) continue
        const stored = (f.pixels[4 * vertex(at) + 3] & 15) / 15
        assert.ok(Math.abs(stored - site.grass) <= 1 / 30)
        total += site.grass
        n++
      }
    return total / n
  }
  try {
    for (const supply of [1, maxSupply]) {
      if (supply > 1) f.reform({ ...formation, conifer: supply, broadleaf: supply }, autumn)
      const trees = land.population
      assert.ok(trees >= 500000)
      for (const id of [5, 6, 7, 8]) assert.ok(cover(id) > 0.6, 'insufficient cover at view ' + id)
      f.advance(7)
      assert.ok(cover(8) > 0.5)
      assert.equal(land.population, trees)
    }
  } finally {
    f.reset()
  }
})

test('The same water level leaves different memories. Batching days preserves the state and tree losses', () => {
  const week = () => {
    f.set({ stage: 6, open: true })
    f.advance(7)
    f.set({ stage: 0 })
  }
  f.set({ open: true })
  f.advance(7)
  const dry = f.sample(B)
  assert.equal(dry.days, 0)
  assert.equal(land.population, count)
  f.reset()
  week()
  const wet = f.sample(B)
  assert.equal(wet.days, 7)
  assert.equal(wet.depth, 0)
  assert.ok(wet.surface > dry.surface && wet.soil > dry.soil && wet.grass < dry.grass)
  const survivors = land.population
  assert.ok(survivors < count)
  const result = f.pixels.slice()
  f.reset()
  f.set({ stage: 6, open: true })
  for (let i = 0; i < 7; i++) f.advance(1)
  f.set({ stage: 0 })
  assert.deepEqual(f.pixels, result)
  assert.equal(land.population, survivors)
  assert.deepEqual(f.sample(B), wet)
  f.reset()
  assert.deepEqual(f.pixels, initial)
  assert.equal(land.population, count)
})

test('An actual canopy gap changes exposure before growth. Reset restores mature stands', () => {
  const before = f.sample(A)
  const removed = f.clearGap(A)
  assert.ok(removed > 0)
  assert.equal(f.clearGap(A), 0)
  const gap = f.sample(A)
  assert.ok(gap.light > before.light && gap.wind > before.wind)
  assert.equal(gap.grass, before.grass)
  assert.equal(f.sample(B).days, 0)
  f.advance(1)
  assert.ok(f.sample(A).grass > gap.grass)
  f.reset()
  assert.deepEqual(f.sample(A), before)
  assert.deepEqual(f.weather, autumn)
  assert.equal(f.day, 0)
  assert.deepEqual(f.pixels, initial)
})

test('Weather is a forcing. Invalid edits cannot change a field revision', () => {
  const before = f.sample(A)
  f.set({ rain: 0, wind: 0 })
  assert.equal(f.sample(A).soil, before.soil)
  assert.equal(f.sample(A).wind, 0)
  f.advance(1)
  const dry = f.sample(A)
  f.reset()
  f.set({ rain: 20, wind: 0 })
  f.advance(1)
  assert.ok(f.sample(A).soil > dry.soil)
  const revision = f.revision
  for (const n of [-1, NaN, Infinity, 32]) {
    assert.throws(() => f.advance(n))
    assert.throws(() => f.set({ stage: n, open: true }))
  }
  assert.equal(f.revision, revision)
  f.reset()
})
