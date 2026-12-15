import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { evaluate, geometryKeys, parseWorld, serializeWorld, Runtime } from '../src/engine/index'
import { pebbleCover, coverStride } from '../src/engine/cover'
import { cameraNear, canTraceTerrain } from '../src/engine/policy'
import { scarpChart, scarpPoint, scarpSites, talusFan } from '../src/engine/scarps'
import { surfaceAt } from '../src/engine/rocks'
import { trailField } from '../src/engine/trail'
import { sceneKey, materialKey } from '../src/three/scene-key'
import { volcanicBases, volcanicShape } from '../src/three/stone-detail'
import type { Boulder } from '../src/engine/rocks'
import { daylightPower } from '../src/three/sky-light'
import { scanRegion, surfaceNames, validPack } from '../src/three/scan-pack'
import type { World } from '../src/engine/world'

const names = [
  '00-rime',
  '01-boreal',
  '02-solace',
  '03-krossa',
  '04-stokksnes',
  '05-landmannalaugar',
  '06-skye',
  '07-wadi-rum',
  '08-namib',
  '09-black-mountains',
]
const load = (i: number) => parseWorld(readFileSync('worlds/' + names[i] + '.json', 'utf8'))
function incline(grade: number, base = 0) {
  return {
    positions: Float32Array.from(
      [-16000, 16000].flatMap((z) => [-16000, 16000].flatMap((x) => [x, base + grade * x, z])),
    ),
    indices: Uint32Array.of(0, 2, 1, 2, 3, 1),
  }
}
function sample() {
  const w = load(6)
  w.terrain.ledges = {
    face: 'ledge',
    fields: [{ center: [0, 0], radius: 30, span: 11, count: 3 }],
    pebbles: 6,
  }
  delete w.terrain.elevation!.trail
  return w
}

test('Mountain palettes select only their four surface layers and preserve dry ranges', () => {
  const layers = [
    ['lava', 'scree', 'moss', 'snow'],
    ['lava', 'scree', 'moss', 'snow'],
    ['rock', 'sand', 'gravel', 'clay'],
    ['lava', 'scree', 'moss', 'snow'],
    ['lava', 'shore', 'moss', 'snow'],
    ['lava', 'scree', 'moss', 'snow'],
    ['lava', 'scree', 'turf', 'snow'],
  ]
  for (const [i, keys] of layers.entries()) {
    const w = load(i)
    assert.deepEqual(surfaceNames(w), keys)
    assert.equal(scanRegion(w), i === 2 ? 'desert' : 'highlands')
    assert.equal(canTraceTerrain(w), i === 5 || i === 6)
    assert.deepEqual(parseWorld(serializeWorld(w)), w)
    assert.ok(cameraNear(w, true, true) < 0.15)
    assert.equal(cameraNear(w, true), 0.8)
  }
  for (const i of [7, 8, 9]) {
    const w = load(i)
    assert.equal(scanRegion(w), 'desert')
    assert.deepEqual(surfaceNames(w), ['gravel', 'sand', 'clay', 'rock', 'fan'])
    assert.equal(canTraceTerrain(w), true)
    assert.equal(w.terrain.ledges, undefined)
    assert.deepEqual(
      daylightPower(evaluate(w, 0)),
      w.environment.lighting ?? { direct: 1, sky: 1, bounce: 1 },
    )
  }
})

test('Optional scan data rejects missing channels, failed LOD indices and invalid dimensions', () => {
  const shape = { positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] }
  const pack = {
    version: 1,
    layers: { lava: { id: 'lava', side: 1024, extent: [2, 2, 0.166] } },
    shapes: Array.from({ length: 4 }, () => Array.from({ length: 5 }, () => structuredClone(shape))),
  }
  const ok = () => validPack(pack, ['lava'], () => true)
  assert.ok(!validPack(undefined, ['lava'], () => true))
  assert.ok(!validPack(pack, ['lava'], (_, k) => k !== 'properties'))
  assert.ok(ok())
  pack.shapes[2][4].indices[2] = 3
  assert.ok(!ok())
  pack.shapes[2][4].indices[2] = 2
  pack.layers.lava.extent[0] = 0
  assert.ok(!ok())
})

test('Sediment, shelf and lighting edits invalidate only the affected stage', () => {
  const w = sample(),
    edit = structuredClone(w)
  const check = (v: World) => parseWorld(JSON.stringify(v))
  edit.terrain.ledges!.fields[0].span += 1
  assert.notEqual(sceneKey(edit), sceneKey(w))
  assert.equal(materialKey(edit), materialKey(w))
  assert.deepEqual(geometryKeys(edit), geometryKeys(w))
  edit.terrain.ledges!.face = 'crag'
  assert.notEqual(materialKey(edit), materialKey(w))
  edit.terrain.ledges!.face = 'sandstone'
  assert.throws(() => check(edit))
  const light = structuredClone(w)
  light.environment.lighting = { direct: 0, sky: 1, bounce: 1 }
  assert.notEqual(materialKey(light), materialKey(w))
  assert.equal(materialKey(light, true), materialKey(w, true))
  assert.equal(sceneKey(light, true), sceneKey(w, true))
  const key = sceneKey(light)
  light.environment.lighting.direct = 1
  assert.equal(sceneKey(light), key)
  for (const bad of [
    { span: 2.99 },
    { count: 0 },
    { count: 5 },
    { radius: 0 },
    { span: 181 },
    { center: [Infinity, 2] },
  ]) {
    const v = sample()
    Object.assign(v.terrain.ledges!.fields[0], bad)
    assert.throws(() => check(v))
  }
  // Changing a cool highland to exposed sandstone does not turn it
  // into a wind simulation or invalidate its inherited lava shelves.
  const shelf = sample()
  shelf.terrain.elevation!.biome = 'sandstone'
  assert.equal(scanRegion(check(shelf)), 'highlands')
  const desert = load(9)
  desert.terrain.ledges = w.terrain.ledges
  assert.throws(() => check(desert))
  for (const density of [-1, 26]) {
    const v = sample()
    v.terrain.ledges!.pebbles = density
    assert.throws(() => check(v))
  }
})

test('The outcrop seed rerolls only exposed rock and talus on the same terrain', () => {
  const original = sample(),
    terrain = incline(0.45)
  const old = scarpSites(original, terrain),
    fan = talusFan(original, terrain, old)
  const alternate = structuredClone(original)
  alternate.terrain.ledges!.seed = 0
  const restored = parseWorld(serializeWorld(alternate))
  const sites = scarpSites(restored, terrain)
  assert.equal(restored.seed, original.seed)
  assert.notDeepEqual(sites, old)
  assert.notDeepEqual(talusFan(restored, terrain, old), fan)
  assert.deepEqual(geometryKeys(original), geometryKeys(restored))
  assert.equal(materialKey(original, true), materialKey(restored, true))
  assert.notEqual(sceneKey(original, true), sceneKey(restored, true))
  assert.deepEqual(sites, scarpSites(alternate, terrain))
  alternate.terrain.ledges!.seed = original.seed
  assert.deepEqual(scarpSites(alternate, terrain), old)
  assert.deepEqual(talusFan(alternate, terrain, old), fan)
  for (const value of [-1, 0.5, 2 ** 32]) {
    alternate.terrain.ledges!.seed = value
    assert.throws(() => parseWorld(JSON.stringify(alternate)))
  }
})

test('A new outcrop on an unchanged bed lifts the live lens and saved view together', async () => {
  const w = sample()
  const start = {
    eye: [0, 2, 0] as [number, number, number],
    target: [1, 3, -1] as [number, number, number],
    fov: 43,
  }
  w.bookmarks = [{ id: 'shelf', label: '암벽', frame: 0, ...start }]
  w.camera = [
    { at: 0, ...start },
    { at: 1, ...start, eye: [1, 2, 0] },
  ]
  const terrain = incline(0)
  const viewer = new Runtime(
    {
      prepare: () => ({ draw() {}, dispose() {} }),
      resize() {},
      dispose() {},
      viewObstacles: () => () => 4,
    },
    async () => ({ terrain, sections: [], plants: [], rocks: [], noise: new Uint8Array() }),
  )
  try {
    await viewer.load(serializeWorld(w), { bookmark: 'shelf' })
    const before = viewer.terrain
    await viewer.load(serializeWorld(w), { fitSurvey: true })
    assert.equal(viewer.terrain, before)
    assert.equal(viewer.world!.bookmarks![0].eye[1], 4.2)
    assert.equal(viewer.manual!.pose().eye[1], 4.2)
    assert.equal(viewer.manual!.pose().fov, 43)
  } finally {
    await viewer.dispose()
  }
})

test('A supported exposure faces downhill, avoids the water and leaves a continuous path', () => {
  const w = sample(),
    t = incline(0.45)
  const list = scarpSites(w, t)
  assert.equal(list.length, 3)
  assert.deepEqual(list, scarpSites(structuredClone(w), t))
  assert.deepEqual(scarpSites(w, incline(0)), [])
  assert.deepEqual(scarpSites(w, incline(1.5)), [])
  const wet = sample()
  wet.water = { level: 50, color: '#112233' }
  assert.deepEqual(scarpSites(wet, t), [])
  for (const s of list) {
    assert.ok(s.nx < -0.95)
    assert.ok(s.span <= 11 && s.span > 6.9)
    assert.ok(s.level > surfaceAt(t, s.x, s.z))
  }
  const path = (w.terrain.elevation!.trail = {
    points: [
      [0, -60],
      [0, 60],
    ],
    width: 3,
    depth: 0,
  })
  const route = trailField(path)
  const walked = scarpSites(w, t)
  assert.ok(walked.length > 0)
  for (const s of walked) assert.ok(route.distance(s.x, s.z, 50) >= route.width + s.span * 0.59)
  const stones = talusFan(w, t, walked)
  assert.ok(stones.length > 0)
  for (const {
    center: [x, , z],
    scale,
  } of stones)
    assert.ok(route.distance(x, z, 60) >= route.width + scale[0])
  w.terrain.ledges!.fields[0].radius = 2
  assert.deepEqual(scarpSites(w, t), [])
})

test('The common cliff chart preserves aspect ratio and buries only the open rim', () => {
  const p = Float32Array.of(-2, 0, -1, 2, 2, 1, 0, 2, 0)
  assert.deepEqual([...scarpChart(p)], [-65, 6, 29.5, 65, 71, 94.5, 0, 71, 62])
  assert.equal(p[0], -2)
  const t = incline(0.41)
  const s = scarpSites(sample(), t)[0]
  const bed = (x: number, z: number) => surfaceAt(t, x, z)
  const rim = scarpPoint(s, 0, 71, 62, bed, 0)
  const cap = scarpPoint(s, 0, 71, 62, bed, 255)
  assert.ok(rim.y < rim.floor)
  assert.ok(rim.drop > 0)
  assert.equal(cap.drop, 0)
  assert.ok(cap.y > cap.floor)
  assert.deepEqual([rim.x, rim.z], [cap.x, cap.z])
})

test('Granules stay on their support triangles after a seek, replay and density edit', () => {
  const w = sample(),
    t = incline(0.33)
  const sampleField = (density: number) => {
    w.terrain.ledges!.pebbles = density
    const field = pebbleCover(w, t, true)!
    field.update(2.15, 0.35)
    const a = field.values.slice(0, field.count * coverStride)
    assert.ok(field.count > 50)
    field.update(376, 125)
    field.update(2.15, 0.35)
    assert.deepEqual(a, field.values.slice(0, field.count * coverStride))
    const rows = []
    for (let i = 0; i < a.length; i += coverStride) {
      assert.ok(Math.abs(surfaceAt(t, a[i], a[i + 2]) - a[i + 1]) < 0.0001)
      assert.ok(a[i + 3] >= 0.024 && a[i + 3] <= 0.23)
      rows.push(a.slice(i, i + coverStride).join('/'))
    }
    return new Set(rows)
  }
  const dense = sampleField(7)
  const sparse = sampleField(3)
  assert.ok(dense.size > sparse.size)
  for (const key of sparse) assert.ok(dense.has(key))
  w.terrain.ledges!.pebbles = 0
  assert.equal(pebbleCover(w, t), undefined)
  w.terrain.ledges!.pebbles = 7
  const steep = pebbleCover(w, incline(1.2))!
  steep.update(0, 0)
  assert.equal(steep.count, 0)
})

test('Volcanic variants depend on the footprint, not slope, altitude, camera or yaw', () => {
  for (const [width, expected] of [
    [0.1, [0, 1]],
    [1, [1, 2]],
    [3, [1, 2, 3]],
    [8, [2, 3]],
  ] as const) {
    const used = new Set<number>()
    for (let i = 0; i < 128; i++) {
      const stone: Boulder = {
        id: 'lava/' + i,
        center: [i * 0.18, 1, -i * 0.045],
        scale: [width, 0.5 * width, 0.96 * width],
        yaw: 0,
        tilt: 0,
      }
      const k = volcanicShape(stone)
      used.add(k)
      stone.yaw = Math.PI * 0.75
      stone.tilt = 0.09
      stone.center[1] = 534
      assert.equal(volcanicShape(stone), k)
      assert.ok(volcanicBases[k].height <= 1 && volcanicBases[k].level <= 2)
    }
    assert.deepEqual([...used].sort(), [...expected])
  }
})

test('Large footprints favor a slab closer to the authored size without becoming identical', () => {
  const slabs = (width: number) => {
    let count = 0
    for (let i = 0; i < 256; i++)
      if (
        volcanicShape({
          id: 'rock/' + i,
          center: [i * 0.18, 1, -i * 0.045],
          scale: [width, width * 0.5, width * 0.96],
          yaw: 0,
          tilt: 0,
        }) === 3
      )
        count++
    return count
  }
  assert.ok(slabs(9) > slabs(4.3) + 32)
  assert.ok(slabs(9) < 250)
})

test('The folded back varies along strike but stays monotone from buried edge to scan', () => {
  const terrain = incline(0.41)
  const site = { ...scarpSites(sample(), terrain)[0], dip: 0, erosion: 0, level: 100 }
  const bed = () => 0
  const mid = []
  for (let u = -48; u <= 48; u += 3) {
    let last = -Infinity
    for (let rim = 0; rim <= 255; rim++) {
      const p = scarpPoint(site, u, 71, 41, bed, rim)
      assert.ok(p.y >= last)
      last = p.y
      if (!rim) assert.ok(p.y < 0)
      if (rim === 100) mid.push(p.y)
    }
  }
  assert.ok(Math.max(...mid) - Math.min(...mid) > site.span * 0.05)
})

test('Exposed backs of upright ledges collect support blocks where the hill stops short', () => {
  const w = sample(),
    terrain = incline(0.25)
  const site = { ...scarpSites(w, terrain)[0], x: 0, z: 0, level: 3, span: 10, nx: -1, nz: 0 }
  const behind = () => talusFan(w, terrain, [site]).filter((t) => t.center[0] > 0)
  assert.ok(behind().some((t) => t.scale[0] > 1.4))
  site.level = 0.3
  assert.equal(behind().length, 0)
  site.level = 3
  w.terrain.ledges!.face = 'crag'
  assert.equal(behind().length, 0)
})
