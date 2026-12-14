import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  changedParts,
  compile,
  decodeElevation,
  generateParts,
  geometryKeys,
  parseWorld,
  plant,
  serializeWorld,
  surfaceAt,
  surveyCamera,
} from '../src/engine/index'
import { duneSection, vertexWindShadow } from '../src/engine/aeolian'
import { materialKey, sceneKey } from '../src/three/scene-key'

const namib = () => parseWorld(readFileSync('worlds/08-namib.json', 'utf8'))

test('An erg needs a transport bearing and cannot inherit a river or cliff biome', () => {
  const w = namib()
  assert.deepEqual(parseWorld(serializeWorld(w)), w)
  for (const change of [
    { dunes: undefined },
    { biome: 'grassland' },
    { channelOffset: 10 },
    { channelDepth: 2 },
    { jointing: 1 },
  ]) {
    const doc = namib()
    Object.assign(doc.terrain.elevation!, change)
    assert.throws(() => parseWorld(JSON.stringify(doc)))
  }
  const beach = JSON.parse(readFileSync('worlds/04-stokksnes.json', 'utf8'))
  beach.terrain.elevation.dunes.playaLevel = 10
  assert.throws(() => parseWorld(JSON.stringify(beach)))
})

test('A continuous transverse dune has a shorter steeper lee and a level toe', () => {
  assert.equal(duneSection(0), 0)
  assert.ok(Math.abs(duneSection(0.82) - 1) < 1e-12)
  const dx = 0.0001
  assert.ok(duneSection(dx) < dx && duneSection(-dx) < dx)
  assert.ok(1 - duneSection(0.82 + dx) > 3 * (1 - duneSection(0.82 - dx)))
  for (let i = -100; i <= 100; i++) {
    const s = duneSection(i / 100)
    assert.ok(s >= 0 && s <= 1 + 1e-12)
    assert.ok(Math.abs(s - duneSection(i / 100 + 1)) < 1e-12)
  }
})

test('Reversing the transport bearing swaps the protected toe of a ridge. A plane casts no shadow', () => {
  const side = 1025,
    heights = new Float32Array(side * side)
  const grid = { id: 'ridge', side, heights }
  const points = Float32Array.of(-125, 0, 0, 125, 0, 0, 16000, 0, 0)
  for (let z = 0; z < side; z++) heights[z * side + 512] = 60
  assert.deepEqual([...vertexWindShadow(grid, points, 90, 1600)], [0, 1, 0])
  assert.deepEqual([...vertexWindShadow(grid, points, -90, 1600)], [1, 0, 0])
  for (let i = 0; i < heights.length; i++) heights[i] = (i % side) * 4
  assert.deepEqual([...vertexWindShadow(grid, points, -90, 1600)], [0, 0, 0])
})

test('Colour, wind speed and weathering uniforms preserve geometry. Sun and wind edits do not move roots', () => {
  const source = namib(),
    changed = namib()
  changed.terrain.elevation!.dunes!.sand = '#c9a471'
  changed.terrain.weathering = 0
  changed.environment.wind = -20
  changed.environment.azimuth = 78
  assert.deepEqual(geometryKeys(source), geometryKeys(changed))
  assert.equal(sceneKey(source), sceneKey(changed))
  assert.equal(materialKey(source), materialKey(changed))
  changed.terrain.elevation!.dunes!.heading += 90
  assert.notEqual(geometryKeys(source).terrain, geometryKeys(changed).terrain)
  assert.notEqual(materialKey(source), materialKey(changed))
})

test('Namib cameras clear the actual surface, outer fields fade and plant-only edits reuse the same wind data', async () => {
  const w = namib()
  const grid = await decodeElevation('namib', readFileSync('worlds/relief/namib.r16.gz'))
  const wide = await decodeElevation(
    'namib-surround',
    readFileSync('worlds/relief/surround/namib.r16.gz'),
  )
  const { terrain, plants } = compile(w, w.render.terrainCells, grid, wide)
  const survey = surveyCamera(w, terrain)
  assert.equal(survey.frames, 721)
  assert.ok(survey.minimum!.meters > 3)
  assert.equal(survey.outside, null)
  for (const {
    eye: [x, y, z],
  } of w.bookmarks!)
    assert.ok(y > surfaceAt(terrain, x, z))
  for (const name of ['runoff', 'windShadow'] as const) {
    const field = terrain[name]!,
      ring = terrain.surround![name]!
    assert.equal(field.buffer, ring.buffer)
    assert.equal(field.length, terrain.positions.length / 3)
    assert.equal(ring.length, terrain.surround!.positions.length / 3)
    assert.ok(field.every((v) => v >= 0 && v <= 1) && field.some((v) => v > 0))
    assert.ok(ring.subarray(field.length).every((v) => v === 0))
  }
  const edited = namib()
  edited.meadows![0].windwardThinning = 0
  const { positions, branches, indices, windShadow } = terrain
  const changes = changedParts(geometryKeys(edited), geometryKeys(w))
  assert.deepEqual(changes, {
    terrain: false,
    plants: true,
    rocks: false,
    noise: false,
    sections: false,
  })
  const next = generateParts({
    world: edited,
    changes,
    positions,
    indices,
    branches,
    windShadow,
  }).plants!
  // The authored clay pan is level enough that thinning has no effect.
  assert.ok(plants.length > 0)
  assert.deepEqual(next, plants)
  assert.deepEqual(
    generateParts({ world: w, changes, positions, indices, branches, windShadow }).plants,
    plants,
  )
})

test('On a synthetic windward slope, fixed-root thinning responds to the interpolated wind shadow', () => {
  const w = namib()
  w.terrain.elevation!.dunes!.heading = 90
  const positions = Float32Array.of(-200, -40, -200, 200, 40, -200, -200, -40, 200, 200, 40, 200)
  const patch = w.meadows![0]
  patch.center = [0, 0]
  w.meadows = [patch]
  patch.windwardThinning = 1
  const exposed = plant(w, { positions, windShadow: new Float32Array(4) })
  const lee = plant(w, { positions, windShadow: new Float32Array(4).fill(1) })
  w.terrain.elevation!.dunes!.heading = -90
  const back = plant(w, { positions })
  patch.windwardThinning = 0
  const all = plant(w, { positions })
  assert.deepEqual(back, all)
  assert.ok(exposed.length > 0 && exposed.length < lee.length && lee.length < all.length)
  const roots = new Map(lee.map((p) => [p.id, p]))
  for (const p of exposed) assert.deepEqual(p, roots.get(p.id))
})
