import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as T from 'three/webgpu'
import { cliffTop } from '../src/engine/view-obstacles'
import {
  evaluate,
  geometryKeys,
  parseWorld,
  serializeWorld,
  Runtime,
  cameraAt,
} from '../src/engine/index'
import { slopeTexture } from '../src/engine/landform'
import { scarpPoint, scarpSites, talusFan } from '../src/engine/scarps'
import { surfaceAt } from '../src/engine/rocks'
import { materialKey, sceneKey } from '../src/three/scene-key'
import { daylightSky, projectSky, skyCoefficients } from '../src/three/sky-light'
import { buildTree, treeRay } from '../src/three/trace/tree'
import { triangles } from '../src/three/trace/scene'
import { contactMap, rangeLayer } from '../src/three/contact'
import { stoneTier } from '../src/three/stone-detail'
import { pebbleContacts } from '../src/three/pebbles'

const mountains = () => parseWorld(readFileSync('worlds/09-black-mountains.json', 'utf8'))
const near = (a: number, b: number, eps = 1e-5) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`)

test('Daylight powers round-trip and stay live. A change of texture source rebuilds only the appearance', () => {
  const w = mountains()
  const edited = structuredClone(w)
  edited.environment.lighting = { direct: 0, sky: 1.7, bounce: 2.5 }
  assert.deepEqual(parseWorld(serializeWorld(edited)), edited)
  assert.equal(sceneKey(w), sceneKey(edited))
  assert.equal(materialKey(w), materialKey(edited))
  assert.deepEqual(geometryKeys(w), geometryKeys(edited))
  edited.render.passes = { ...edited.render.passes, scans: false }
  assert.notEqual(sceneKey(w), sceneKey(edited))
  assert.notEqual(materialKey(w), materialKey(edited))
  assert.deepEqual(geometryKeys(w), geometryKeys(edited))
  edited.environment.lighting.sky = 3.01
  assert.throws(() => parseWorld(JSON.stringify(edited)))
})

test('A scarp edit invalidates the render geometry without shifting the measured bed', () => {
  const w = mountains()
  const edited = structuredClone(w)
  const field = edited.terrain.elevation!.piedmont!.scarps![0]
  field.radius += 1
  assert.notEqual(sceneKey(w), sceneKey(edited))
  assert.equal(materialKey(w), materialKey(edited))
  assert.deepEqual(geometryKeys(w), geometryKeys(edited))
  field.count = 5
  assert.throws(() => parseWorld(JSON.stringify(edited)))
})

test('The RG16 horizon field is cell-centred, datum-invariant and finite at zero relief', () => {
  const grid = new Float32Array([0, 2, 4, 4, 6, 8, 8, 10, 12])
  const a = slopeTexture(grid, 3, 4)
  assert.deepEqual(
    a,
    slopeTexture(
      grid.map((v) => v - 101.25),
      3,
      4,
    ),
  )
  assert.equal(a.heightRange, 12)
  assert.equal(a.side, 2)
  for (const [i, h] of [3, 5, 7, 9].entries()) {
    const k = i * 2
    near(((a.levels[k] * 256 + a.levels[k + 1]) * 12) / 65535, h, 0.0001)
  }
  const flat = slopeTexture(grid.fill(132), 3, 4)
  assert.equal(flat.heightRange, 0)
  assert.ok(flat.levels.every((x) => x === 0))
})

test('Constant sky produces unit irradiance above and half at the side. Sky power rotates with the sun', () => {
  const sh = projectSky(skyCoefficients(), (_, v) => v.set(1, 1, 1))
  near(sh[0].x + sh[2].x + sh[8].x * 2, 1, 0.002)
  near(sh[0].x + sh[1].x + sh[7].x - sh[8].x, 0.5, 0.002)
  near(sh[0].x - sh[2].x + sh[8].x * 2, 0, 0.002)
  const w = mountains()
  w.environment.azimuth = 90
  const right = daylightSky(skyCoefficients(), evaluate(w, 0))
  w.environment.azimuth = 270
  const left = daylightSky(skyCoefficients(), evaluate(w, 0))
  near(left[1].x, -right[1].x, 0.0001)
  assert.ok(right[1].x > 0.01)
})

function slope(grade: number, bedrock = 1) {
  const positions = Float32Array.from(
    [-16000, 16000].flatMap((z) => [-16000, 16000].flatMap((x) => [x, x * grade, z])),
  )
  const weights = Float32Array.from([0, 1, 2, 3].flatMap(() => [bedrock, 1 - bedrock, 0, 0]))
  return {
    positions,
    piedmont: {
      weights,
      offsets: new Float32Array(4),
      budget: { removed: 0, gravel: 0, fines: 0, trapped: 0, exported: 0 },
    },
  }
}
test('Cliff generation rejects flat or sediment-only ground and seats open boundaries below the support triangles', () => {
  const w = mountains()
  assert.deepEqual(scarpSites(w, slope(0)), [])
  assert.deepEqual(scarpSites(w, slope(0.58, 0)), [])
  const g = slope(0.58)
  const sites = scarpSites(w, g)
  assert.ok(sites.length >= 4)
  assert.deepEqual(sites, scarpSites(w, g))
  const bed = (x: number, z: number) => surfaceAt(g, x, z)
  for (const s of sites) {
    assert.ok(s.nx < -0.94)
    for (const x of [-64, 0, 64])
      for (const [y, z] of [
        [75, 0],
        [0, 66],
        [0, 0],
      ]) {
        const hit = scarpPoint(s, x, y, z, bed)
        assert.ok(hit.y < hit.floor)
      }
  }
  const fallen = talusFan(w, g, sites)
  assert.ok(fallen.length > sites.length * 96)
  for (const {
    center: [x, y, z],
    support,
  } of fallen) {
    assert.ok(y < bed(x, z))
    near(Math.hypot(...support!), 1)
  }
  w.seed++
  assert.notDeepEqual(sites, scarpSites(w, g))
})

test('A tilted scan overhang lifts a fitted track, a bookmark and its live camera only above real triangles', async () => {
  const g = slope(0)
  const site = {
    x: 0,
    z: 0,
    nx: 0.6,
    nz: 0.8,
    span: 130,
    depth: 0.83,
    height: 1,
    level: 11,
    crest: 0,
    erosion: 0,
    dip: 0.2,
  }
  const p = new Float32Array([-10, 71, 60, 10, 71, 60, 0, 73, 70, -10, 65, 60, 10, 65, 60, 0, 65, 70])
  const cap = cliffTop(g, [site], p, new Uint32Array([0, 1, 2, 3, 5, 4]))
  near(cap(0, 0), 11.4)
  near(cap(3.2, -2.4), 12.2)
  assert.equal(cap(9, 9), -Infinity)
  const w = mountains()
  const pose = (x: number) => ({
    eye: [x, 2, 0] as [number, number, number],
    target: [x + 1, 3, -3] as [number, number, number],
    fov: 40,
  })
  w.bookmarks = [{ frame: 0, id: 'edge', label: '등성이', ...pose(0) }]
  w.camera = [
    { at: 0, ...pose(-30) },
    { at: 1, ...pose(30) },
  ]
  let requests = 0
  const viewer = new Runtime(
    {
      prepare: () => ({ draw() {}, dispose() {} }),
      resize() {},
      dispose() {},
      viewObstacles() {
        requests++
        return cap
      },
    },
    async () => ({
      terrain: { ...slope(0), indices: new Uint32Array([0, 1, 2, 2, 1, 3]) },
      sections: [],
      plants: [],
      rocks: [],
      noise: new Uint8Array(),
    }),
  )
  try {
    await viewer.load(serializeWorld(w), { bookmark: 'edge' })
    assert.equal(requests, 0)
    near(viewer.manual!.pose().eye[1], 2)
    w.seed++
    await viewer.load(serializeWorld(w), { fitSurvey: true })
    assert.equal(requests, 1)
    const saved = viewer.world!.bookmarks![0]
    near(saved.eye[1], 11.6)
    near(saved.target[1], 12.6)
    near(viewer.manual!.pose().eye[1], 11.6)
    assert.ok(cameraAt(viewer.world!.camera, 0.5).eye[1] >= 11.699)
    near(viewer.terrain!.bed(0, 0), 0)
  } finally {
    await viewer.dispose()
  }
})

test('Ray hierarchy stays bounded across coincident centimetre pieces and kilometre outliers', () => {
  const n = 12000
  const p = new Float32Array(n * 12),
    f = new Uint32Array(n * 4)
  for (let i = 0; i < n; i++) {
    const x = i % 3 === 0 ? 0 : i % 3 === 1 ? (i + 1) * 2 : Math.pow(2, -(i % 60))
    p.set([x, -1, -2, 0, x + 1, -1, -2, 0, x, 1, -2, 0], i * 12)
    f.set([3 * i, 3 * i + 1, 3 * i + 2, i], i * 4)
  }
  const tree = buildTree(p, f, 6)
  assert.ok(tree.depth <= 31)
  const words = new Uint32Array(tree.nodes.buffer)
  let covered = 0
  for (let k = 7; k < words.length; k += 8) {
    assert.ok(words[k] <= 6)
    covered += words[k]
  }
  assert.equal(covered, n)
  assert.equal(new Set(f.filter((_, i) => i % 4 === 3)).size, n)
  const intersect = treeRay(tree)
  assert.equal(intersect(-1, 0, 0, 0, 0, -1).face, -1)
  assert.equal(intersect(0.1, 0, 0, 0, 0, -1, 1.99).face, -1)
  for (let i = 1; i < n; i += 303) {
    const hit = intersect(2 * (i + 1) + 0.12, 0, 0, 0, 0, -1)
    near(hit.distance, 2)
    assert.equal(f[4 * hit.face + 3], i)
  }
  assert.throws(() => buildTree(p, new Uint32Array([n * 3, 0, 1, 0])))
})

test('A camera-relative snapshot includes visible instances only and survives an 8192 m rebase', () => {
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera()
  const instances = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshBasicMaterial(), 3)
  instances.setMatrixAt(0, new T.Matrix4().makeTranslation(0, 0, -3))
  instances.setMatrixAt(1, new T.Matrix4().makeTranslation(0, 0, -8))
  instances.setMatrixAt(2, new T.Matrix4().makeTranslation(0, 0, -1))
  instances.count = 2
  instances.castShadow = true
  scene.add(instances)
  const hidden = instances.clone()
  hidden.visible = false
  scene.add(hidden)
  const shadowProxy = instances.clone()
  shadowProxy.layers.set(rangeLayer)
  scene.add(shadowProxy)
  const frame = evaluate(mountains(), 0)
  const a = triangles(scene, camera, frame)
  assert.equal(a.faces.length / 4, 24)
  camera.position.x = instances.position.x = 8192
  const b = triangles(scene, camera, frame)
  assert.deepEqual(a, b)
  near(treeRay(buildTree(a.vertices, a.faces))(0, 0, 0, 0, 0, -1).distance, 2.5)
})

test('Projected diameter refines a small foreground rock and preserves a denser base mesh', () => {
  assert.equal(stoneTier(0.125, 1000, 64), 0)
  assert.equal(stoneTier(0.125, 1000, 4), 1)
  assert.equal(stoneTier(0.125, 1000, 1), 2)
  assert.equal(stoneTier(0.125, 1000, 4, 552), 0)
  assert.equal(stoneTier(1.25, 1000, 400), 1)
})

test('Orthographic shadow grids are stable along the sun ray and snap to 256-texel cells', () => {
  const origin = new T.Vector3(),
    eye = new T.Vector3()
  const sun = new T.Vector3(0, 0, -1)
  for (const mode of ['gravel', 'apron', 'boulders', 'rocks'] as const) {
    const p = contactMap(mode)
    const { light } = p
    const { shadow } = light
    const span = shadow.camera.right
    eye.set(0, 0, 0)
    p.align(eye, sun, true, origin)
    shadow.needsUpdate = false
    eye.set(span * 0.11, 0, 699)
    p.align(eye, sun, false, origin)
    assert.equal(shadow.needsUpdate, false)
    eye.x = span * 0.13
    p.align(eye, sun, false, origin)
    assert.equal(shadow.needsUpdate, true)
    near((light.target.position.x / (2 * span)) * shadow.mapSize.x, 256)
    light.dispose()
  }
})

test('Static clast contact follows its yaw and is removed in a material inspection', () => {
  const patch = pebbleContacts()
  const eye = new T.Vector3(2, 0, 2)
  const rock = {
    id: 'clast',
    center: [2, 0, 2] as [number, number, number],
    scale: [1, 0.6, 0.42] as [number, number, number],
    yaw: 0,
    tilt: 0,
  }
  patch.set(eye, undefined, [rock])
  const map = patch.map
  const at = (x: number, y: number) => Number(map.image.data![map.image.width * y + x])
  assert.ok(at(498, 480) > at(480, 498))
  patch.set(eye, undefined, [{ ...rock, yaw: Math.PI / 2 }])
  assert.ok(at(498, 480) < at(480, 498))
  patch.set(eye)
  assert.ok(patch.center.distanceTo(new T.Vector2(2, 2)) > patch.span)
  map.dispose()
})
