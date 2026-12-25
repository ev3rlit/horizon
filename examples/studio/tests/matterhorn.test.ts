import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  BufferAttribute,
  BufferGeometry,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  Vector3,
} from 'three/webgpu'
import {
  cameraAt,
  decodeElevation,
  geometryKeys,
  heightAt,
  parseWorld,
  scatter,
  surfaceAt,
  terrainMesh,
} from '../../../packages/engine/src/index'
import { readElevation } from '../../../packages/engine/src/elevation'
import { debrisFans, screeCover } from '../../../packages/engine/src/scree'
import { moraineHeight } from '../../../packages/engine/src/moraine'
import { trailAt, trailWear } from '../../../packages/engine/src/trail'
import { conifers, treeHabitat } from '../../../packages/engine/src/woodland'
import { plant } from '../../../packages/engine/src/meadow'
import { gneissTile } from '../../../src/three/gneiss'
import { gravelHeight } from '../../../src/three/gravel'
import { spruceBatches } from '../../../src/three/spruce'
import { sceneKey, materialKey } from '../../../src/three/scene-key'

const source = readFileSync('examples/studio/worlds/09-matterhorn.json', 'utf8')
const world = parseWorld(source)
const site = world.terrain.elevation!
const alpine = site.alpine!

test('Compact and full gravel keep the same two-metre repeat at negative coordinates', () => {
  for (const side of [512, 1024]) {
    const pixels = new Uint8Array(side * side)
    pixels[0] = 36
    pixels[side - 1] = 72
    pixels[side * (side - 1)] = 92
    pixels[pixels.length - 1] = 200
    for (const [x, z] of [
      [0, 0],
      [-2, 2],
      [4594, -1918],
    ]) {
      assert.equal(gravelHeight(pixels, x, z), 100 / 255)
      assert.equal(gravelHeight(pixels, x + 2 / 256, z), 0)
      assert.equal(gravelHeight(pixels, x - 1 / 256, z), side === 512 ? 68 / 255 : 0)
    }
  }
})

test('Alpine controls reject invalid footprints and unrelated scene profiles', () => {
  const base = JSON.parse(readFileSync('examples/studio/worlds/00-rime.json', 'utf8'))
  for (const flag of [
    'grassColonies',
    'cloudOcclusion',
    'cloudDetail',
    'rockFissures',
    'compactAlpine',
    'alpineClay',
  ]) {
    base.render.passes = { [flag]: true }
    assert.throws(() => parseWorld(JSON.stringify(base)))
  }
  const w = JSON.parse(source)
  w.terrain.elevation.alpine.trail.points.length = 1
  assert.throws(() => parseWorld(JSON.stringify(w)))
  w.terrain.elevation.alpine.trail = alpine.trail
  w.terrain.elevation.alpine.moraines[0].width = 0
  assert.throws(() => parseWorld(JSON.stringify(w)))
  w.terrain.elevation.alpine.moraines = alpine.moraines
  w.water.windFetch = -1
  assert.throws(() => parseWorld(JSON.stringify(w)))
})

test('Debris reaches a slope break below a chute, without climbing to a rim or crossing water', () => {
  const profile = [600, 560, 510, 450, 392, 339, 302, 280, 261, 241, 224, 209, 198, 195, 194, 190, 189]
  const side = profile.length
  const h = Float32Array.from(
    { length: side ** 2 },
    (_, i) => profile[Math.floor(i / side)] + Math.abs((i % side) - 8) * 6,
  )
  const copy = h.slice()
  const cover = debrisFans(h, side, 24, 198)
  assert.deepEqual(h, copy)
  assert.deepEqual(cover, debrisFans(h, side, 24, 198))
  assert.ok(cover[side * 9 + 8] > 0.8)
  assert.ok(cover[side * 9 + 8] > cover[side * 9 + 4])
  assert.ok(cover[side * 9 + 8] > cover[side * 2 + 8])
  assert.ok(cover.every((v, i) => v >= 0 && v <= 1 && (h[i] > 198 || v === 0)))
  const gentle = Float32Array.from(h, (_, i) => 520 - 4 * Math.floor(i / side))
  assert.ok(debrisFans(gentle, side, 24, 0).every((v) => !v))
  assert.throws(() => debrisFans(h, side - 1, 24, 0))
  assert.throws(() => debrisFans(h, side, 0, 0))
})

test('A ridge deposits material, stops at bedrock and runs out at its toe', () => {
  const ridge = { from: [0, 15, 0], to: [120, -5, 0], width: 40 } as const
  const height = (x: number, z: number, y = -30) =>
    moraineHeight([{ ...ridge, from: [...ridge.from], to: [...ridge.to] }], x, z, 1, y, () => 0)
  assert.equal(height(0, 0), 15)
  assert.equal(height(60, 0), 5)
  assert.equal(height(0, 0, 26), 26)
  assert.ok(height(20, 15) < height(20, 2))
  assert.equal(height(30, 57), -30)
  assert.equal(height(180, 0), -30)
  for (let i = 0; i < 80; i++) {
    const bed = 12 * Math.sin(i * 0.77)
    assert.ok(height(3 * i - 20, i - 32, bed) >= bed)
  }
})

test('Trail cut, foot traffic and planting share a metric centreline and a feathered shoulder', () => {
  const trail = alpine.trail!
  for (const [x, y, z] of trail.points) {
    const cross = trailAt(trail, x, z)!
    assert.ok(Math.abs(cross.level - y) < 0.001)
    assert.equal(cross.wear, 1)
    assert.equal(cross.shoulder, 1)
  }
  const worn = trailWear(trail, new Float32Array(trail.points.flat()))
  assert.ok(worn.every((x) => x === 1))
  assert.equal(trailAt(trail, ...site.focus!), undefined)
  const line: typeof trail = {
    width: 2,
    points: [
      [0, 1, 0],
      [10, 2, 0],
    ],
  }
  assert.equal(trailAt(line, 5, 0)!.level, 1.5)
  assert.equal(trailAt(line, 5, 2)!.wear, 0)
  assert.ok(trailAt(line, 5, 2)!.shoulder > 0)
  assert.ok(trailAt(line, 5, 9.99)!.shoulder < 0.0001)
  assert.equal(trailAt(line, 5, 10), undefined)
})

test('Gneiss carries repeatable signed slopes and cavity light in a compact RGBA field', () => {
  const texels = gneissTile(64)
  assert.deepEqual(texels, gneissTile(64))
  assert.throws(() => gneissTile(63), RangeError)
  for (let component = 0; component < 3; component++) {
    const values = texels.filter((_, i) => i % 4 === component)
    assert.ok(Math.max(...values) - Math.min(...values) > 80)
  }
  assert.ok(texels.every((v, i) => i % 4 !== 3 || v === 255))
})

test('Tight spruce bounds enclose every tilted crown and keep each root exactly once', () => {
  const trees = Array.from({ length: 182 }, (_, i) => ({
    center: [4500 + (i % 14) * 4, i / 4, -1830 + Math.floor(i / 14) * 7] as [number, number, number],
    height: 4 + (i % 16),
    radius: 1 + (i % 11) / 4,
    yaw: i * 0.92,
    tone: (i % 13) / 12,
    detail: 0,
  }))
  const mat = new MeshBasicMaterial()
  const origin = new Vector3(4511, 0, -1824)
  const stand = spruceBatches(trees, mat, origin)
  const roots = new Set(trees.map(({ center }) => center.join(',')))
  const point = new Vector3()
  const transform = new Matrix4()
  assert.ok(stand.group.children.length > 1)
  assert.ok(stand.group.position.equals(origin.clone().negate()))
  for (const mesh of stand.group.children) {
    assert.ok(mesh instanceof InstancedMesh)
    const bounds = mesh.boundingSphere!
    const positions = mesh.geometry.getAttribute('position')
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, transform)
      assert.ok(roots.delete(point.setFromMatrixPosition(transform).toArray().join(',')))
      for (let j = 0; j < positions.count; j++) {
        point.fromBufferAttribute(positions, j).applyMatrix4(transform)
        assert.ok(bounds.containsPoint(point))
      }
    }
  }
  assert.equal(roots.size, 0)
  stand.dispose()
  mat.dispose()
})

test('Geometry, material and hot edit keys invalidate the stages that consume each setting', () => {
  const next = parseWorld(source)
  next.render.passes!.compactAlpine = false
  assert.deepEqual(geometryKeys(next), geometryKeys(world))
  assert.notEqual(materialKey(next), materialKey(world))
  const weather = parseWorld(source)
  weather.render.passes!.cloudOcclusion = false
  assert.notEqual(sceneKey(weather), sceneKey(world))
  assert.deepEqual(geometryKeys(weather), geometryKeys(world))
  const lake = parseWorld(source)
  lake.water!.windFetch! += 90
  assert.notEqual(materialKey(lake), materialKey(world))
  for (const change of ['moraines', 'trail', 'woodland']) {
    const w = parseWorld(source)
    const a = w.terrain.elevation!.alpine!
    if (change === 'moraines') a.moraines![0].width += 5
    if (change === 'trail') a.trail!.points[0][0] += 4
    if (change === 'woodland') a.woodland!.timberline -= 90
    assert.notEqual(sceneKey(w), sceneKey(world))
    assert.notEqual(geometryKeys(w).terrain, geometryKeys(world).terrain)
    if (change !== 'moraines') assert.notEqual(materialKey(w), materialKey(world))
  }
})

test('Swiss summit, planted roots and settled blocks agree with the actual walking mesh', async () => {
  const grid = await decodeElevation(
    site.id,
    readFileSync('examples/studio/worlds/relief/matterhorn.r16.gz'),
  )
  assert.equal(grid.side, 2049)
  const top = readElevation(grid, -3235, 2610)
  assert.ok(top > 4460 && top < 4480)
  const terrain = terrainMesh(world, world.render.terrainCells, grid)
  assert.equal(readElevation(grid, -3235, 2610), top)
  assert.ok(surfaceAt(terrain, -3235, 2610) > 2650)
  const mesh = new BufferGeometry()
  mesh.setAttribute('position', new BufferAttribute(terrain.positions, 3))
  mesh.setIndex(new BufferAttribute(terrain.indices, 1))
  mesh.computeVertexNormals()
  const scree = screeCover(terrain, site.focus!, world.water!.level)
  assert.ok(scree.some((v) => v > 0.5))
  const potential = treeHabitat(world, terrain, mesh.getAttribute('normal').array, scree)
  assert.ok(potential.every((v, i) => scree[i] < 0.62 || v === 0))
  const wear = trailWear(alpine.trail!, terrain.positions)
  for (let i = 0; i < wear.length; i++) potential[i] *= Math.max(0, 1 - 2 * wear[i])
  const level = world.water!.level
  const trees = conifers({ terrain, potential, level, seed: world.seed }, site.focus!)
  assert.ok(trees.length > 1000)
  for (const {
    center: [x, y, z],
  } of trees) {
    assert.ok(y > level && y <= alpine.woodland!.timberline + 150)
    assert.ok(Math.abs(y - surfaceAt(terrain, x, z)) < 1e-4)
    assert.ok((trailAt(alpine.trail!, x, z)?.wear ?? 0) < 0.5)
  }
  for (const {
    center: [x, , z],
  } of plant(world, terrain))
    assert.ok((trailAt(alpine.trail!, x, z)?.wear ?? 0) < 1)
  const stones = scatter(world, terrain)
  const slab = stones.find((s) => s.id === 'moraine/2')!
  const [x, y, z] = slab.center
  const bed = surfaceAt(terrain, x, z)
  assert.ok(bed > y && bed - y < slab.scale[1] * 0.5)
  for (const {
    center: [x, , z],
    scale: [width],
  } of stones)
    if (width > 0.18) assert.ok((trailAt(alpine.trail!, x, z)?.wear ?? 0) <= 0.08)
  // Check the Hermite path between its control points as well as its ends.
  const blocks = stones.map(({ center, scale }) => ({ center, radius: Math.hypot(...scale) / 2 }))
  const last = world.camera.at(-1)!.at * 24
  for (let i = 0; i <= last; i++) {
    const [x, y, z] = cameraAt(world.camera, i / 24).eye
    assert.ok(y - Math.max(surfaceAt(terrain, x, z), heightAt(world, x, z, 1, grid), level) > 1.5)
    for (const {
      center: [a, b, c],
      radius,
    } of blocks) {
      if (Math.abs(x - a) > radius + 1.5 || Math.abs(z - c) > radius + 1.5) continue
      assert.ok(Math.hypot(a - x, b - y, c - z) > radius + 1.5)
    }
  }
  mesh.dispose()
})
