import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  trailField,
  trailLine,
  heightAt,
  heightSampler,
  terrainMesh,
  plant,
  scatter,
  geometryKeys,
  parseWorld,
  serializeWorld,
  type Trail,
} from '../src/engine/index'
import { materialKey } from '../src/three/scene-key'

const track: Trail = {
  points: [
    [-5, -55],
    [4, -22],
    [0, 0],
    [14, 35],
    [8, 74],
  ],
  width: 2,
  depth: 0.12,
}

function plain() {
  const w = parseWorld(readFileSync('worlds/03-krossa.json', 'utf8'))
  w.water = null
  w.terrain.elevation = {
    id: 'flat',
    datum: 0,
    grade: [0, 0],
    channelOffset: 0,
    channelDepth: 0,
    sampling: 'adaptive',
    biome: 'grassland',
    trail: structuredClone(track),
  }
  return w
}
const flat = {
  id: 'flat',
  side: 5,
  heights: new Float32Array(25).fill(143),
}
test('A path has a bounded field and interpolates each control point, including reversals', () => {
  const turn: Trail = {
    ...track,
    points: [
      [0, 0],
      [1, 0],
      [0, 0],
      [0, 12],
      [43, 12],
    ],
  }
  for (const route of [track, turn]) {
    const field = trailField(route)
    const path = trailLine(route)
    assert.deepEqual(path[0], route.points[0])
    assert.deepEqual(path.at(-1), route.points.at(-1))
    for (const [x, z] of route.points) assert.ok(field.distance(x, z, 4) < 1e-10)
    for (const [x, z] of path) assert.equal(field.wear(x, z, 0.25), 1)
    assert.equal(field.wear(0, 0, 12), 0)
    assert.equal(field.wear(3200, -400, 0.01), 0)
    assert.equal(field.distance(3200, 0, 400), 400)
    const { data, center, span, size } = field.raster()
    assert.equal(data.length, size ** 2)
    for (let i = 0; i < size; i++) {
      assert.equal(data[i] + data[data.length - 1 - i] + data[i * size] + data[i * size + size - 1], 0)
    }
    for (let j = 5; j < size; j += 5)
      for (let i = 2; i < size; i += 3) {
        const x = center[0] + span * ((i + 0.5) / size - 0.5)
        const z = center[1] + span * ((j + 0.5) / size - 0.5)
        const limit = route.width * 1.5
        assert.equal(Math.round(255 * (1 - field.distance(x, z, limit) / limit)), data[i + j * size])
      }
  }
})
test('Trail size limits, non-degenerate edges and bounded weathering are validated before generation', () => {
  const w = plain()
  assert.deepEqual(parseWorld(serializeWorld(w)), w)
  const e = w.terrain.elevation!
  for (const bad of [
    { depth: -0.1 },
    { gradeLimit: 0 },
    { gradeLimit: 61 },
    { width: 0.02 },
    { points: [[0, 0]] },
    {
      points: [
        [12, 1],
        [12, 1.24],
      ],
    },
    {
      points: [
        [0, 0],
        [0, 1025],
      ],
      width: 12,
    },
    {
      width: 0.5,
      points: [
        [0, 0],
        [0, 179],
      ],
    },
    { points: Array.from({ length: 33 }, (_, i) => [i, 0]) },
  ]) {
    e.trail = { ...track, ...bad } as Trail
    assert.throws(() => parseWorld(JSON.stringify(w)))
  }
  e.trail = track
  e.jointing = 3
  assert.throws(() => parseWorld(JSON.stringify(w)))
  e.jointing = 1.4
  delete e.biome
  assert.throws(() => parseWorld(JSON.stringify(w)))
  e.biome = 'sandstone'
  assert.deepEqual(parseWorld(serializeWorld(w)), w)
})
test('Trail geometry and placement share coordinates. Editing a colour preserves the mesh.', () => {
  const w = plain(),
    change = structuredClone(w)
  const ground = heightAt(w, 0, 0, 0.4, flat)
  change.terrain.elevation!.trail!.depth = 0
  assert.ok(Math.abs(heightAt(change, 0, 0, 0.4, flat) - ground - track.depth) < 1e-10)
  assert.equal(heightAt(change, -324, 18, 1, flat), heightAt(w, -324, 18, 1, flat))
  assert.notEqual(geometryKeys(w).terrain, geometryKeys(change).terrain)
  const before = materialKey(w)
  change.terrain.elevation!.trail!.points[0] = [-17, 12]
  assert.notEqual(materialKey(change), before)
  change.terrain.elevation!.trail = structuredClone(track)
  change.terrain.high = '#bef6c4'
  assert.deepEqual(geometryKeys(w), geometryKeys(change))
  assert.equal(before, materialKey(change))
  const t = terrainMesh(w, 164, flat)
  assert.ok(t.shelter?.every((a) => a === 0))
  const way = trailField(track)
  w.meadows = [{ id: 'path', center: [0, 0], count: 3100, radius: 12, height: 0.34, family: 'sedge' }]
  w.rocks = [{ id: 'talus', center: [0, 0], radius: 12, count: 1720, size: [0.1, 2.12] }]
  const blades = plant(w, t),
    stones = scatter(w, t)
  assert.ok(blades.length > 100 && stones.length > 100)
  for (const {
    center: [x, , z],
  } of blades)
    assert.ok(way.distance(x, z, 5) >= track.width * 0.39)
  for (const {
    center: [x, , z],
    scale,
  } of stones)
    assert.ok(way.distance(x, z, 6) >= track.width * 0.48 + 0.69 * scale[0])
  delete w.terrain.elevation!.trail
  const all = new Set(plant(w, t).map((row) => row.id))
  assert.ok(all.size > blades.length)
  for (const b of blades) assert.ok(all.has(b.id))
})
test('Inland sand is relative to grade and wind, independent of the coastal elevation thresholds', () => {
  const w = plain(),
    e = w.terrain.elevation!
  delete e.trail
  e.biome = 'sandstone'
  e.dunes = { height: 0, heading: 68, wavelength: 60, sand: '#c38a5e' }
  const h = () => heightAt(w, 57.25, 15, 1, flat)
  const dry = h()
  e.dunes.height = 4
  const crest = h()
  assert.notEqual(crest, dry)
  e.dunes.heading = 141
  assert.notEqual(h(), crest)
  e.jointing = 1
  const calm = h()
  e.jointing = 0
  assert.equal(h(), calm)
  const far = heightAt(w, 57.25, 15, 120, flat)
  e.dunes.height = 0
  assert.equal(heightAt(w, 57.25, 15, 120, flat), far)
})
test('A two-pass grade profile limits the centre line, with finite earthworks and intact shoulders', () => {
  const section: Trail = {
    points: [
      [0, 0],
      [16, 0],
      [33, 0],
    ],
    width: 4,
    depth: 0.18,
    gradeLimit: 16,
  }
  let samples = 0
  const bed = (x: number) => 13 + 1.04 * Math.sin(x * 1.35)
  const field = trailField(section, (x) => {
    samples++
    return bed(x)
  })
  const steps = samples
  const output = (x: number, z = 0, spacing = 0.5) => field.shape(x, z, spacing, bed(x))
  for (let i = 1; i <= 330; i++) {
    const x = i / 10
    assert.ok(Math.abs(output(x) - output(x - 0.1)) <= 0.01600001)
    assert.equal(output(x, 8), bed(x))
    assert.equal(output(x, 0, 10), bed(x))
    assert.equal(output(x, 0.25), output(x))
  }
  assert.equal(samples, steps)
  assert.ok(steps <= 8193)
  const hill = (x: number) => x * 25
  const extreme = trailField(section, hill)
  for (const x of [0, 5, 13, 33]) {
    assert.ok(Math.abs(extreme.shape(x, 0, 0.4, hill(x)) - hill(x)) <= section.width)
  }
  assert.equal(trailField({ ...section, gradeLimit: undefined }, bed).shape(2, 0, 0.4, 7), 7)
})

test('Compiled and direct samplers agree. A grade-only edit reuses the trail texture.', () => {
  const w = plain()
  const original = materialKey(w)
  const initial = geometryKeys(w)
  w.terrain.elevation!.trail!.gradeLimit = 21
  assert.deepEqual(parseWorld(serializeWorld(w)), w)
  const sample = heightSampler(w, flat)
  assert.equal(original, materialKey(w))
  assert.notEqual(geometryKeys(w).terrain, initial.terrain)
  for (const [x, z] of [
    [0, 0],
    [1.3, 1.7],
    [2.5, -13],
    [50, 1500],
  ]) {
    assert.equal(sample(x, z, 0.63), heightAt(w, x, z, 0.63, flat))
  }
  assert.throws(() => heightSampler(w))
  assert.throws(() => heightSampler(w, { ...flat, id: 'x' }))
  const direct = heightSampler(w, flat)
  delete w.terrain.elevation!.trail
  assert.equal(direct(360, 450, 1), heightSampler(w, flat)(360, 450, 1))
})
