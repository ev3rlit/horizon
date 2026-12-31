import assert from 'node:assert/strict'
import { test } from 'node:test'
import { survey, sampleAt, grid, rootAddress, type Basin } from './basin'
import { formation } from './succession'
import { autumn } from './growing-season'
import { selection } from './selection'
import { vista } from './route'
import { forms } from './forest'

const empty = { ...formation, years: 0 }
const land = survey(703, empty)
const f = land.fields
function signature(land: Basin) {
  const hash = new Uint32Array(2 * grid.side ** 2)
  for (const { trees } of land.patches) {
    for (let i = 0; i < trees.length; i += 4) {
      const u = sampleAt(trees[i]),
        v = sampleAt(trees[i + 2] - grid.center)
      const k = rootAddress(u, v)
      if (hash[k]) assert.fail('Two stems on the same triangle')
      const variety = Math.floor(trees[i + 3] / 32) % 32
      hash[k] = 1 + Math.floor((u % 1) * 1024) + 1024 * Math.floor((v % 1) * 1024) + 1048576 * variety
    }
  }
  return hash
}
test('The first stand starts empty. The same renderer admits recruitment across all representations and returns to bare land', () => {
  const renderer = selection(land, 1080)
  const eye = vista(land, 1)
  const count = () => {
    renderer.update(eye, 1)
    return forms.reduce((total, id) => total + renderer.count(id), 0)
  }
  assert.equal(land.population, 0)
  assert.equal(count(), 0)
  const capacity = renderer.capacity.crowns
  f.reform(formation)
  assert.ok(land.population <= capacity && count() > 0)
  const before = land.population
  renderer.update(vista(land, 4), 0)
  assert.equal(land.population, before)
  f.reset()
  assert.equal(count(), 0)
  assert.equal(renderer.count('casters'), 0)
  assert.equal(land.population, 0)
})

test('Later cohorts keep early roots and acquire seeds from established neighbours', () => {
  f.reform({ ...formation, years: 10 })
  const early = signature(land)
  const first = land.population
  assert.ok(first > 0)
  assert.equal(f.stand.local, 0)
  f.reform(formation)
  assert.equal(f.stand.cohortSizes[0], first)
  assert.ok(f.stand.local > 0)
  assert.ok(land.population > first)
  const mature = signature(land)
  for (let k = 0; k < early.length; k++)
    if (early[k] && early[k] !== mature[k]) assert.fail('A later cohort moved an earlier root')
  const map = f.speciesMap().slice()
  const records = land.patches.map((p) => p.trees)
  // Interleave actual canopy removal and a different climate before replay.
  f.clearGap({ x: 29, s: 485.75 })
  f.reform(formation, { ...autumn, rain: 0, open: true, stage: 6 })
  f.reform(formation, autumn)
  assert.deepEqual(
    land.patches.map((p) => p.trees),
    records,
  )
  assert.deepEqual(f.speciesMap(), map)
})

test('Absent external seeds cannot appear through local dispersal or a display change', () => {
  f.reform({ ...formation, conifer: 0, broadleaf: 0 })
  assert.equal(land.population, 0)
  assert.equal(f.stand.local, 0)
  f.reform({ ...formation, conifer: 0 })
  assert.equal(f.stand.conifer, 0)
  assert.ok(f.stand.broadleaf > 0)
  f.reform({ ...formation, broadleaf: 0 })
  assert.equal(f.stand.broadleaf, 0)
  assert.ok(f.stand.conifer > 0)
})

test('Rain changes where recruitment succeeds as well as the mixture, without changing the height field', () => {
  const ground = land.height(130.5, 282.75)
  f.reform(formation, { ...autumn, rain: 1 })
  const dry = signature(land),
    dryCount = land.population,
    dryLeaves = f.stand.broadleaf
  f.reform(formation, { ...autumn, rain: 3 })
  const wet = signature(land)
  assert.ok(land.population > dryCount)
  assert.ok(f.stand.broadleaf > dryLeaves)
  assert.ok(dry.some((v, k) => v && !wet[k]))
  assert.ok(wet.some((v, k) => v && !dry[k]))
  assert.equal(land.height(130.5, 282.75), ground)
})

test('A raised river prevents establishment at submerged roots. Invalid changes are atomic', () => {
  f.reform(formation, { ...autumn, stage: 6, open: true })
  for (const { trees } of land.patches)
    for (let i = 0; i < trees.length; i += 4) {
      if (trees[i + 1] >= 6) continue
      const x = trees[i],
        s = trees[i + 2]
      assert.equal(f.floor(x, s), land.height(x, s))
    }
  const before = land.patches,
    rev = f.revision
  for (const invalid of [
    { years: 9 },
    { years: 60 },
    { conifer: -1 },
    { broadleaf: NaN },
    { conifer: 2.01 },
  ]) {
    assert.throws(() => f.reform({ ...formation, ...invalid }, autumn))
  }
  assert.throws(() => f.reform(formation, { ...autumn, wind: Infinity }))
  assert.equal(land.patches, before)
  assert.equal(f.revision, rev)
  assert.equal(f.weather.open, true)
})

test('Two roots in the same square accumulate their own consecutive flood days', () => {
  f.reform(formation, autumn)
  f.set({ stage: 6, open: true })
  const before = signature(land)
  const submerged: number[] = []
  const wet = new Set<number>()
  for (const { trees } of land.patches)
    for (let i = 0; i < trees.length; i += 4) {
      if (trees[i + 1] >= 6) continue
      const x = trees[i],
        s = trees[i + 2]
      if (f.floor(x, s) <= land.height(x, s)) continue
      const id = rootAddress(sampleAt(x), sampleAt(s - grid.center))
      wet.add(id)
      if (Math.floor(trees[i + 3] / 32) % 32 < 16) submerged.push(id)
    }
  const pairs = submerged.filter((id) => before[id ^ 1] && !wet.has(id ^ 1))
  assert.ok(pairs.length > 0)
  const start = land.population
  f.advance(5)
  assert.equal(land.population, start)
  f.advance(1)
  const after = signature(land)
  for (const id of pairs) {
    assert.equal(after[id], 0)
    assert.equal(after[id ^ 1], before[id ^ 1])
  }
})
