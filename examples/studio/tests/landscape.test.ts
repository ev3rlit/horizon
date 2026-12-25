import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import {
  changedParts,
  compile,
  decodeElevation,
  evaluate,
  generateParts,
  geometryKeys,
  groundNear,
  heightAt,
  parseWorld,
  plant,
  scatter,
  serializeWorld,
  surfaceAt,
  surveyCamera,
  talusSuitability,
  terrainMesh,
  terrainProbe,
  type ElevationGrid,
  type World,
} from '../../../packages/engine/src/index'
import { duneSection, vertexWindShadow } from '../../../packages/engine/src/aeolian'
import { materialKey, sceneKey } from '../../../src/three/scene-key'
import { renderWindow } from '../../../src/three/diagnostics'
import { PerspectiveCamera, Vector3, Matrix4 } from 'three/webgpu'
import { terrainRanges, terrainDrawLimit, terrainVisibility } from '../../../src/three/terrain-ranges'

const world = (id = '06-namib') =>
  parseWorld(readFileSync('examples/studio/worlds/' + id + '.json', 'utf8'))
const mountain = () => world('05-landmannalaugar')
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const fake = (h: number, grade = 0): ElevationGrid => ({
  id: 'namib',
  side: 65,
  heights: Float32Array.from({ length: 65 ** 2 }, (_, i) => h + grade * ((i % 65) - 32) * 500),
})

test('Sand and highland controls enforce their required inputs and limits', () => {
  const w = world()
  assert.deepEqual(parseWorld(serializeWorld(w)), w)
  const invalid = (change: (d: World) => void, base = w) => {
    const d = structuredClone(base)
    change(d)
    assert.throws(() => parseWorld(JSON.stringify(d)))
  }
  invalid((d) => delete d.terrain.elevation)
  invalid((d) => delete d.terrain.elevation!.dunes)
  invalid((d) => (d.terrain.elevation!.channelDepth = 10))
  invalid((d) => (d.terrain.snowDrift = 0.1))
  invalid((d) => (d.terrain.elevation!.gullyDepth = 2))
  invalid((d) => (d.terrain.weathering = 1.01))
  invalid((d) => (d.terrain.elevation!.dunes!.wavelength = 1))
  invalid((d) => (d.terrain.elevation!.dunes!.playaLevel = 50001))
  invalid((d) => (d.terrain.elevation!.gullyDepth = -0.1), mountain())
  invalid((d) => (d.rocks![0].talusBias = 1.1), mountain())
  invalid((d) => delete d.terrain.weathering, mountain())
  invalid((d) => (d.terrain.elevation!.dunes!.playaLevel = 20), world('04-stokksnes'))
})

test('The stoss face rises gradually and the slip face returns to the same level without a vertical step', () => {
  const values = Array.from({ length: 1001 }, (_, i) => duneSection(i / 1000))
  assert.ok(Math.abs(values[820] - 1) < 1e-10)
  assert.equal(values[0], 0)
  assert.equal(values[1000], 0)
  for (let i = 1; i <= 1000; i++) {
    assert.ok(i <= 820 ? values[i] > values[i - 1] : values[i] < values[i - 1])
    assert.ok(Math.abs(duneSection(i / 1000 - 4) - values[i]) < 1e-12)
  }
  assert.ok(values[820] - values[830] > 2 * (values[820] - values[810]))
})

test('Regional relief survives dune filtering, direction changes and the playa threshold', () => {
  const w = world(),
    d = w.terrain.elevation!.dunes!
  const high = fake(810),
    low = fake(552),
    tilted = fake(810, 0.125)
  const sample = (grid: ElevationGrid, x: number, z: number, spacing = 1) =>
    heightAt(w, x, z, spacing, grid)
  assert.equal(sample(low, 17, 0), 52)
  const near = sample(high, 17, 19)
  assert.ok(Math.abs(near - 310) > 0.001)
  assert.equal(sample(high, 17, 19, 44), 310)
  d.heading += 90
  assert.notEqual(sample(high, 17, 19), near)
  d.height = 0
  assert.ok(Math.abs(sample(tilted, 80, 66) - 320) < 1e-10)
  assert.equal(sample(high, -108, 66), 310)
  const ridge = fake(810)
  for (let i = 0; i < ridge.heights.length; i++) ridge.heights[i] -= Math.abs((i % 65) - 32) * 200
  d.heading = 90
  const sharp = sample(ridge, 0, 0)
  assert.ok(sharp > 310 && sharp <= 326)
  w.terrain.elevation!.ridgeDetail = 0
  assert.equal(sample(ridge, 0, 0), 310)
})

test('Weathering intensity and pigment edits are uniform-only, pass edits are renderer-only', () => {
  for (const w of [world(), mountain()]) {
    const next = structuredClone(w)
    next.terrain.weathering = 0.44
    next.terrain.rock = '#956134'
    if (next.terrain.elevation?.dunes) next.terrain.elevation.dunes.sand = '#995511'
    assert.equal(evaluate(next, 7).weathering, 0.44)
    assert.deepEqual(geometryKeys(next), geometryKeys(w))
    assert.equal(sceneKey(next), sceneKey(w))
    assert.equal(materialKey(next), materialKey(w))
    next.render.passes = { mistCulling: false, terrainCulling: true }
    assert.deepEqual(geometryKeys(next), geometryKeys(w))
    assert.notEqual(sceneKey(next), sceneKey(w))
    assert.notEqual(materialKey(next), materialKey(w))
  }
  const w = world(),
    next = structuredClone(w)
  next.terrain.elevation!.dunes!.playaLevel = 84
  assert.notEqual(geometryKeys(next).terrain, geometryKeys(w).terrain)
  assert.notEqual(materialKey(next), materialKey(w))
  delete next.terrain.weathering
  assert.notEqual(materialKey(next), materialKey(w))
})

test('An upstream ridge protects a level receiver, never an open tilted plane or the survey boundary', () => {
  const plane = fake(700, 0.44)
  const pts = new Float32Array([0, 0, 0, 0, 0, 16000, -32, 0, 450, 180, 0, 10])
  for (const heading of [0, 30, 90, 180, 270, 340])
    assert.deepEqual(vertexWindShadow(plane, pts, heading, 1600), new Float32Array(4))
  const side = 257
  const ridge = {
    id: 'ridge',
    side,
    heights: Float32Array.from({ length: side * side }, (_, i) => (i % side === 126 ? 100 : 0)),
  }
  const sheltered = vertexWindShadow(ridge, pts, 90, 1600)
  assert.equal(sheltered[0], 1)
  assert.equal(sheltered[1], 0)
  assert.equal(vertexWindShadow(ridge, pts, 270, 1600)[0], 0)
  assert.equal(vertexWindShadow(ridge, pts, 0, 1600)[0], 0)
  assert.deepEqual(sheltered, vertexWindShadow(ridge, pts, 90, 1600))
  assert.ok(vertexWindShadow(ridge, pts, 90, 300)[0] < 1)
  const square = {
    positions: new Float32Array([0, 0, 0, 2, 0, 0, 0, 0, 2, 2, 0, 2]),
    windShadow: new Float32Array([0, 1, 0, 0]),
    shelter: new Float32Array([-1, 0, 1, 0]),
    runoff: new Float32Array([0, 0, 1, 0]),
  }
  const sample = terrainProbe(square, 0.5, 1)
  assert.equal(sample.windShadow, 0.25)
  assert.equal(sample.runoff, 0.5)
  assert.equal(sample.shelter, 0.25)
  assert.equal(terrainProbe(square, 1.5, 1.25).windShadow, 0.375)
})

test('Wind shelter protects established candidates on a locally exposed slope in a plant-only job', () => {
  const w = world()
  const d = w.terrain.elevation!.dunes!
  d.heading = 90
  w.meadows = [{ ...w.meadows![0], center: [0, 0], radius: 25, count: 16000, windwardThinning: 1 }]
  const p = new Float32Array([-50, 10, -50, 50, 40, -50, -50, 10, 50, 50, 40, 50])
  const shadow = new Float32Array(4).fill(1)
  const exposed = plant(w, { positions: p })
  const allowed = plant(w, { positions: p, windShadow: shadow })
  assert.ok(allowed.length > exposed.length)
  const kept = new Set(exposed.map((t) => t.id))
  assert.deepEqual(
    exposed,
    allowed.filter((t) => kept.has(t.id)),
  )
  const before = structuredClone(w)
  before.meadows![0].windwardThinning = 0
  const changes = changedParts(geometryKeys(w), geometryKeys(before))
  assert.equal(changes.terrain, false)
  assert.equal(changes.plants, true)
  const output = generateParts({ world: w, changes, positions: p, windShadow: shadow })
  assert.deepEqual(output.plants, allowed)
})

test('Original Namib survey and surround preserve shared buffers, the entire route, bookmarks and the drainage boundary', async () => {
  const w = world(),
    center = readFileSync('examples/studio/worlds/relief/namib.r16.gz'),
    outer = readFileSync('examples/studio/worlds/relief/surround/namib.r16.gz')
  assert.equal(
    hash(gunzipSync(center)),
    '8bbe1ceee1111aaeb77e1318b21f6872a755a0f006468a703e2b4eb1eaf78baf',
  )
  assert.equal(
    hash(gunzipSync(outer)),
    '0dec65947f7cf61bba8eb35e9d6e32c60433536d5d2b288f50a85e506ba802d6',
  )
  const g = await decodeElevation('namib', center),
    s = await decodeElevation('namib-surround', outer)
  assert.deepEqual([g.side, s.side], [1025, 641])
  const { terrain: t, plants } = compile(w, w.render.terrainCells, g, s)
  const all = t.surround!
  const check = surveyCamera(w, t)
  assert.equal(check.frames, 721)
  assert.ok(!check.outside && !check.submerged && !check.noDirection && check.minimum!.meters > 3)
  for (const {
    eye: [x, y, z],
  } of w.bookmarks!)
    assert.ok(y > surfaceAt(t, x, z) + 0.5)
  assert.ok(plants.length > 0)
  for (const k of ['positions', 'indices', 'runoff', 'shelter', 'windShadow'] as const)
    assert.equal(t[k]!.buffer, all[k]!.buffer)
  assert.equal(all.runoff!.length, all.positions.length / 3)
  assert.ok(t.runoff!.some((x) => x > 0.1))
  assert.ok(
    t.runoff!.every(
      (x, i) =>
        x >= 0 &&
        x <= 1 &&
        (Math.max(Math.abs(t.positions[3 * i]), Math.abs(t.positions[3 * i + 2])) !== 16000 || x === 0),
    ),
  )
  assert.ok(all.runoff!.subarray(t.positions.length / 3).every((x) => x === 0))
  assert.ok(all.windShadow!.subarray(t.positions.length / 3).every((x) => x === 0))
  assert.ok(t.windShadow!.some((x) => x > 0.8))
  assert.ok(t.windShadow!.every((x) => x >= 0 && x <= 1))
  // Independent containment check on every index, including the outer belt.
  const ranges = terrainRanges(t)
  assert.ok(ranges.length > 2)
  let cursor = 0
  const point = new Vector3()
  for (const { start, count, bounds } of ranges) {
    assert.equal(start, cursor)
    assert.equal(count % 3, 0)
    for (let i = start; i < start + count; i++) {
      const a = 3 * all.indices[i]
      if (!bounds.containsPoint(point.fromArray(all.positions, a)))
        assert.fail('outside batch at vertex ' + a / 3)
    }
    cursor += count
  }
  assert.equal(cursor, all.indices.length)
  assert.throws(() => terrainRanges(t, 0), RangeError)
  // Check dropped intervals against independent per-vertex clip coordinates,
  // including a shifted origin and an artificial mirror on the lee slope.
  const level = 256
  const select = terrainVisibility(t, level)
  const camera = new PerspectiveCamera(43, 2.4, 0.8, 60000)
  let omitted = 0
  for (const { eye, target } of w.bookmarks!.slice(0, 5)) {
    const origin = new Vector3(2048, 0, 8192)
    camera.position.set(...eye).sub(origin)
    camera.lookAt(new Vector3(...target).sub(origin))
    camera.updateMatrixWorld()
    const matrix = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    const draws = select(camera, origin).filter((r) => r.count)
    assert.ok(draws.length <= terrainDrawLimit && draws.length > 0)
    let cursor = 0
    for (const { start, count } of [...draws, { start: all.indices.length, count: 0 }]) {
      assert.ok(start >= cursor && start % 3 === 0 && count % 3 === 0)
      for (let j = cursor; j < start; j += 1) {
        const k = all.indices[j] * 3
        for (const reflected of [false, true]) {
          point.fromArray(all.positions, k)
          if (reflected) point.y = 2 * level - point.y
          point.sub(origin).applyMatrix4(matrix)
          if (Math.max(Math.abs(point.x), Math.abs(point.y), Math.abs(point.z)) <= 1)
            assert.fail('visible vertex omitted ' + j)
        }
        omitted++
      }
      cursor = start + count
    }
  }
  assert.ok(omitted > all.indices.length * 0.25)
})

test('Sub-grid cuts are bounded, vanish on flat, coarse and border samples and preserve the DEM', () => {
  const w = mountain()
  w.terrain.elevation!.incision = 0
  const g = fake(860, 0.6)
  g.id = 'landmannalaugar'
  const base = structuredClone(w)
  delete base.terrain.elevation!.gullyDepth
  const cut = (x: number, z: number, spacing: number, grid = g) =>
    heightAt(base, x, z, spacing, grid) - heightAt(w, x, z, spacing, grid)
  const source = g.heights.slice()
  let maximum = 0
  for (let z = -45; z < 45; z++) {
    const d = cut(0, z, 1)
    assert.ok(d >= 0 && d <= w.terrain.elevation!.gullyDepth! + 1e-9)
    maximum = Math.max(maximum, d)
    assert.equal(cut(0, z, 14), 0)
    assert.equal(cut(15990, z, 1), 0)
  }
  assert.deepEqual(source, g.heights)
  assert.ok(maximum > 1)
  g.heights.fill(860)
  assert.equal(cut(0, 0, 1), 0)
})

test('Scree interpolates the rendered triangle and a scatter-only job keeps every surviving stone stable', async () => {
  const plane = {
    positions: new Float32Array([0, 0, 0, 0, 0, 2, 2, 0, 0]),
    shelter: new Float32Array([0, 1, 0]),
    runoff: new Float32Array([0, 0, 1]),
  }
  assert.ok(
    Math.abs(talusSuitability(plane, [0, 1, 2], 0.5, 1) - (0.39 + 0.36 * 0.5 + 0.55 * 0.25)) < 1e-6,
  )
  const w = mountain()
  const g = await decodeElevation(
    'landmannalaugar',
    readFileSync('examples/studio/worlds/relief/landmannalaugar.r16.gz'),
  )
  w.render.terrainCells = 128
  const mesh = terrainMesh(w, 128, g)
  const original = structuredClone(w)
  for (const f of original.rocks!) delete f.talusBias
  const old = scatter(original, mesh)
  const changes = changedParts(geometryKeys(w), geometryKeys(original))
  assert.deepEqual(changes, {
    rocks: true,
    plants: false,
    sections: false,
    terrain: false,
    noise: false,
  })
  const { positions, indices, branches, shelter, runoff } = mesh
  const output = generateParts({ world: w, changes, positions, indices, branches, shelter, runoff })
  assert.deepEqual(output.rocks, scatter(w, mesh))
  assert.ok(output.rocks!.length < old.length && output.rocks!.length > 0)
  const survivors = new Set(output.rocks!.map((b) => b.id))
  assert.deepEqual(
    output.rocks,
    old.filter((b) => survivors.has(b.id)),
  )
  assert.throws(() => generateParts({ world: w, changes, positions, indices, branches }), /너덜/)
})

test('A near-plane corner stays below eye clearance on a low, wide lens and preserves the standard far views', () => {
  for (const fov of [39, 55, 79])
    for (const aspect of [1.33, 2.4, 3.5]) {
      const d = groundNear(0.65, fov, aspect)
      const h = d * Math.tan((fov * Math.PI) / 360)
      assert.ok(Math.hypot(d, h, h * aspect) < 0.65)
      assert.equal(groundNear(10, fov, aspect), 0.8)
    }
  assert.equal(groundNear(-1, 65, 2), 0.06)
})

test('GPU window accounts for overlapping, out-of-order and zero-length passes without adding their durations', () => {
  const origin = 90071992547409930n
  const stamps = BigUint64Array.from(
    [1_000_000n, 3_000_000n, 0n, 2_000_000n, 1_000_000n, 1_000_000n],
    (v) => origin + v,
  )
  assert.deepEqual(renderWindow(stamps), {
    ms: 3,
    spans: [
      [1, 3],
      [0, 2],
      [1, 1],
    ],
  })
  for (const a of [[], [1n], [0n, 1n], [1n, 1n], [7n, 6n]])
    assert.equal(renderWindow(new BigUint64Array(a)), null)
})
