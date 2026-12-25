// Use the published engine package as an independent camera consumer.
import assert from 'node:assert/strict'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { cameraAt, parseWorld, serializeWorld, surveyCamera, surfaceAt, fps } from 'everlight-engine/core'
import { compileExample } from '../examples/compile.mjs'
import { sha, json } from '../scripts/sequence/store.mjs'
import { altitudeFit, resample } from '../scripts/rail/fit.mjs'
import { groundPath } from '../scripts/rail/path.mjs'

const out = process.env.OUT ?? 'artifacts/rail'
const from = (path) => readFile(path, 'utf8')
const simple = parseWorld(await from('examples/studio/worlds/00-rime.json'))
const key = (at, x, y) => ({ at, eye: [x, y, 0], target: [x + 70, y + 5, 1], fov: 48 })
simple.camera = [key(0, 0, 4), key(4, 6, 10), key(12, 18, 8)]
const terrain = {
  positions: Float32Array.of(-20, -2, -20, 20, 2, -20, -20, -2, 20, 20, 2, 20),
  indices: Uint32Array.of(0, 2, 1, 2, 3, 1),
}
simple.water = null
const data = { terrain, rocks: [], sections: [] }
const units = resample(simple.camera, 192, 1.5)
assert.equal(units.length, 33)
const fit = altitudeFit(units, 192, 0.22)
const line = fit(Array.from({ length: 193 }, (_, i) => 5000 - i / 42))
assert.ok(line.every((y, i) => Math.abs(y - (5000 - (i * 6) / 42)) < 1e-8))
const raw = altitudeFit(units, 192, 0)
const signal = units.map((k, i) => key(k.at, i, 5 * Math.cos(i)))
const exact = raw(Array.from({ length: 193 }, (_, i) => cameraAt(signal, i / 24).eye[1]))
assert.ok(exact.every((y, i) => Math.abs(y - signal[i].eye[1]) < 1e-10))
const pass = groundPath(simple, data)
assert.equal(pass.report.offset, 0)
assert.ok(Math.abs(pass.report.stats.low - 1.7) < 1e-8)
assert.ok(Math.abs(pass.report.stats.high - 1.7) < 1e-8)
assert.throws(() => groundPath(simple, data, { speed: 20 }), /수평 길이/)
assert.throws(() => groundPath(simple, data, { height: NaN }), /높이/)
assert.throws(() => groundPath(simple, data, { frames: 1 }), /프레임/)
assert.throws(() => groundPath(simple, data, { shift: -2 }), /범위|거리/)
const stone = { center: [6, 2.3, 0], scale: [0.5, 0.5, 0.5] }
const blocked = { ...data, rocks: [stone] }
assert.throws(() => groundPath(simple, blocked, { shift: 0 }), /장애물/)
assert.equal(Math.abs(groundPath(simple, blocked).report.offset), 0.75)
const tower = { ...data, sections: [{ center: [6, 2.3, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }] }
assert.throws(() => groundPath(simple, tower, { shift: 0.75 }), /장애물/)
assert.equal(Math.abs(groundPath(simple, tower).report.offset), 1.25)
const swamped = { ...simple, water: { level: 6, color: '#0c464b' } }
const wet = groundPath(swamped, data)
assert.ok(Math.abs(wet.report.stats.low - 1.7) < 1e-9)
assert.ok(Math.abs(parseWorld(wet.file).camera[3].eye[1] - 7.7) < 1e-9)
assert.equal(resample(simple.camera, 400, 1).length, 64)
console.log('PASS Hermite fitting, elevated plane, water level, obstacle bounds and invalid tracks')

const cases = [
  ['03-krossa', 14, ['lava-02', 'ground-07', 'lava-09']],
  ['04-stokksnes', 4, ['shore-02', 'shore-01', 'shore-05']],
  ['05-landmannalaugar', 4, ['fold-09', 'fold-05', 'fold-08']],
  ['rainline', 4, ['lava-01', 'lava-02', 'ground-01']],
  ['cottongrass', 4, ['grass-01', 'river-08', 'mist-03']],
  ['cloudbreak', 4, ['mist-08', 'mist-05', 'ground-03']],
]
const library = JSON.parse(await from('docs/references/terrain.json')).photos
await mkdir(out, { recursive: true })
const results = []
for (const [name, shift, photos] of cases) {
  const input = (name.startsWith('0') ? 'examples/studio/worlds/' : 'docs/references/worlds/') + name + '.json'
  const source = await from(input)
  const world = parseWorld(source)
  const before = serializeWorld(world)
  const mesh = await compileExample(world)
  const result = groundPath(world, mesh, { shift, photos })
  const {
    file,
    report: { trials, stats, ...meta },
  } = result
  assert.equal(serializeWorld(world), before)
  const track = parseWorld(file)
  assert.equal(serializeWorld(track), file)
  const same = structuredClone(track)
  for (const field of ['name', 'bookmarks', 'camera']) same[field] = world[field]
  assert.deepEqual(same, world)
  for (const [i, mark] of track.bookmarks.entries()) {
    assert.equal(mark.reference, photos[i])
    assert.ok(library.some((p) => p.serial === mark.reference))
    const { eye, target, fov } = cameraAt(track.camera, mark.frame / fps)
    assert.deepEqual([eye, target, fov], [mark.eye, mark.target, mark.fov])
  }
  const survey = surveyCamera(track, mesh.terrain)
  assert.ok(!survey.outside && !survey.submerged && !survey.noDirection)
  assert.ok(stats.fittedAcceleration < stats.rawAcceleration)
  assert.ok(stats.slowest > 1.49 && stats.fastest < 1.51)
  assert.ok(stats.lower >= 1.5 && stats.upper <= 1.9 && stats.separation >= 0.18)
  // Use a much denser, incommensurate clock to challenge the 96 Hz
  // bound. Include all obstacles near the actual trajectory, chosen
  // independently by a sphere around the start and the full travel.
  const checks = meta.frames * 17
  const [x0, , z0] = track.camera[0].eye
  const close = mesh.rocks
    .map((rock) => [...rock.center, 0.8 * Math.max(...rock.scale)])
    .filter(([x, , z, r]) => Math.hypot(x - x0, z - z0) <= stats.distance + r + 6)
  assert.equal(mesh.sections.length, 0)
  let low = Infinity,
    high = -Infinity,
    nearest = stats.obstacleCap
  for (let j = 0; j <= checks; j++) {
    const {
      eye: [x, y, z],
    } = cameraAt(track.camera, j / (fps * 17))
    const h = y - Math.max(surfaceAt(mesh.terrain, x, z), world.water?.level ?? -Infinity)
    low = Math.min(low, h)
    high = Math.max(high, h)
    for (const [u, v, w, r] of close) {
      const d2 = (x - u) ** 2 + (y - v) ** 2 + (z - w) ** 2
      if (d2 < (nearest + r) ** 2) nearest = Math.sqrt(d2) - r
    }
  }
  assert.ok(low >= stats.lower && high <= stats.upper && nearest >= stats.separation)
  await writeFile(join(out, name + '.json'), file)
  results.push({
    input,
    source: sha(source),
    world: sha(file),
    name,
    photos,
    ...meta,
    stats,
    trials: trials.length,
    atOriginalPosition: trials[0],
    independent: { samples: checks + 1, hz: fps * 17, low, high, nearest },
  })
  console.log(
    name,
    meta.offset,
    'm',
    low,
    high,
    'accel RMS',
    stats.rawAcceleration,
    stats.fittedAcceleration,
  )
}
await writeFile(join(out, 'results.json'), json({ fps, results }))
