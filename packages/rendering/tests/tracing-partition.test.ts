import assert from 'node:assert/strict'
import { test } from 'node:test'
import { render } from '../src/render'
import { standardMaterial } from '../src/features'
import { sheetMesh, type RenderScene } from '../src/host'
import { freezeFrame, reframeFrame } from '../src/offline'
import { createPacker, type PackedScene } from '../src/tracing/packing'
import { writeTree } from '../src/tracing/packing/bvh'

function plates(coincident = false): RenderScene {
  return {
    camera: { position: [0, 0, 12], rotation: [0, 0, 0, 1], near: 0.05, fov: 0.8 },
    size: [32, 24],
    document: render.define('test.layout', standardMaterial('gray')),
    world: {
      id: 'plates',
      revision: 0,
      textures: [],
      lights: [],
      environment: {},
      meshes: [sheetMesh('plate', { columns: 1, rows: 1, at: (u, v) => [u - 0.5, v - 0.5, 0] })],
      surfaces: [{ id: 'metal', program: 'gray' }],
      instances: Array.from({ length: 97 }, (_, i) => ({
        id: 'panel' + i,
        mesh: 'plate',
        surface: 'metal',
        position: coincident
          ? [0, 0, 0]
          : [(i % 6) - 3, (Math.floor(i / 6) % 5) - 2, Math.floor(i / 30)],
        scale: i % 2 ? [-1.5, 1, 1] : [1, 1.5, 1],
        castShadow: i % 5 !== 0,
      })),
    },
  }
}
// Parallel rays from z=12 through axis-aligned unit sheets. A nearest hit has
// maximal z, then minimal original instance ID. Drop the centre of selected sheets.
function hit(scene: RenderScene, p: PackedScene, x: number, y: number, shadow: boolean, leaf: number) {
  const a = p.scene
  const nearest = (ids: number[]) => {
    let t = Infinity,
      id = -1
    for (const i of ids) {
      const item = scene.world.instances[i],
        [u, v, z] = item.position
      const [sx, sy] = item.scale as readonly number[]
      if (shadow && !item.castShadow) continue
      if (Math.abs(x - u) > Math.abs(sx) / 2 || Math.abs(y - v) > Math.abs(sy) / 2) continue
      if (i % 3 === 0 && Math.abs(x - u) < 0.2) continue
      if (12 - z < t || (12 - z === t && i < id)) {
        t = 12 - z
        id = i
      }
    }
    return { id, t }
  }
  const ids: number[] = []
  const visit = (root: number, depth: number) => {
    const k = root * 4
    assert(depth <= 31)
    if (x < a[k] || x > a[k + 4] || y < a[k + 1] || y > a[k + 5]) return
    const left = a[k + 3],
      right = a[k + 7]
    if (left >= 0) {
      visit(right, depth + 1)
      visit(left, depth + 1)
    } else {
      assert(right > 0 && right <= leaf)
      for (let j = 0; j < right; j++) ids.push(a[(-left - 1 + j * 4) * 4 + 12])
    }
  }
  visit(a[0], 1)
  assert.deepEqual(nearest(ids), nearest([...scene.world.instances.keys()]))
}
test('instance layout preserves visibility, equal-distance IDs, BLAS and sample addresses', () => {
  for (const scene of [plates(), plates(true)]) {
    const f = freezeFrame(scene, { time: 0, frame: 0 })
    const base = createPacker({ split: 'midpoint', leaf: 8 }).pack(f)
    for (const split of ['midpoint', 'sah', 'weighted-sah'] as const)
      for (const leaf of [8, 2] as const) {
        const p = createPacker({ split, leaf }).pack(f)
        assert.deepEqual(p.geometry, base.geometry)
        assert.equal(p.geometryKey, base.geometryKey)
        assert.equal(p.placementKey, base.placementKey)
        assert.deepEqual(p.sceneHead.slice(4, 8), base.sceneHead.slice(4, 8))
        assert.deepEqual(p.scene, createPacker({ split, leaf }).pack(f).scene)
        for (let x = -17; x <= 13; x++)
          for (let y = -11; y <= 11; y++)
            for (const shadow of [false, true]) hit(scene, p, x / 4, y / 4, shadow, leaf)
      }
  }
})
test('queued plans have private headers even after another view, cancellation and eviction', async () => {
  const scene = plates(),
    first = freezeFrame(scene, { time: 0, frame: 0 })
  const second = reframeFrame(first, { camera: scene.camera, time: 1, frame: 24 })
  const packer = createPacker()
  const a = packer.pack(first)
  const late = Promise.resolve().then(() => a.scene)
  const b = packer.pack(second)
  assert.equal(b.sceneKey, a.sceneKey)
  assert.equal(b.geometry, a.geometry)
  assert.equal(b.builds, 0)
  assert.notEqual(a.sceneHead.buffer, b.sceneHead.buffer)
  assert.notDeepEqual(a.sceneHead, b.sceneHead)
  assert.equal(b.sceneLength, b.scene.length)
  assert(b.sceneHead.length < b.sceneLength)
  b.scene.fill(0)
  packer.clear()
  assert.deepEqual(await late, createPacker().pack(first).scene)
  assert.deepEqual(a.scene.subarray(0, a.scenePrefix), a.sceneHead)
})
test('invalid partition, empty non-root leaf and traversal depth overflow are rejected', () => {
  assert.throws(() => createPacker({ leaf: 3 as 2 }), /Unknown instance partition/)
  const tree = { nodes: new Float64Array(8), keys: Uint32Array.of(0), stack: new Uint32Array(64) }
  const write = () => writeTree(new Float32Array(8), 0, tree, 0, 4)
  tree.nodes[6] = -1
  assert.throws(write, /Invalid BVH leaf/)
  tree.nodes[6] = 0 // a corrupted child points to the root
  assert.throws(write, /exceeds/)
})

test('weighted SAH isolates a very large sheet even when all mesh centres coincide', () => {
  const scene = plates(true)
  const instances = scene.world.instances.map((item, i) =>
    i === 0 ? { ...item, scale: [-1000, 1000, 1] as const } : item,
  )
  const frame = freezeFrame(
    { ...scene, world: { ...scene.world, instances }, size: [2582, 1080] },
    { time: 0, frame: 0 },
  )
  const count = createPacker({ split: 'sah', leaf: 2 }).pack(frame)
  const weighted = createPacker({ split: 'weighted-sah', leaf: 2 }).pack(frame)
  assert.equal(weighted.geometryKey, count.geometryKey)
  assert.equal(weighted.placementKey, count.placementKey)
  assert.deepEqual(weighted.geometry, count.geometry)
  const a = weighted.scene
  const children = [a[4 * a[0] + 3], a[4 * a[0] + 7]]
  const sheet = children.find((node) => a[4 * node + 3] < 0 && a[4 * node + 7] === 1)
  assert.notEqual(sheet, undefined)
  const address = -a[4 * sheet! + 3] - 1
  assert.equal(a[4 * address + 12], 0)
  assert.equal(a[4 * address + 15], 0) // authored shadow flag, independent of the new order
  assert.deepEqual(createPacker().pack(frame).scene, a)
})

test('skewed mesh extents respect the finite traversal stack and conserve every placement', () => {
  const scene = plates(true)
  const instances = scene.world.instances.map((item, i) => ({
    ...item,
    scale: 2 ** (i - 48),
  }))
  const frame = freezeFrame(
    { ...scene, world: { ...scene.world, instances }, size: [1280, 1920] },
    { time: 0, frame: 0 },
  )
  const a = createPacker({ split: 'weighted-sah', leaf: 2 }).pack(frame).scene
  const ids: number[] = []
  const visit = (root: number, depth: number) => {
    assert(depth <= 31)
    const lo = a[4 * root + 3],
      hi = a[4 * root + 7]
    if (lo >= 0) {
      visit(lo, depth + 1)
      visit(hi, depth + 1)
    } else {
      assert(hi === 1 || hi === 2)
      for (let i = 0; i < hi; i++) ids.push(a[4 * (-lo - 1 + 4 * i) + 12])
    }
  }
  visit(a[0], 1)
  assert.deepEqual(
    ids.sort((a, b) => a - b),
    [...instances.keys()],
  )
})

test('the two packed tree levels contain every node and original ordinal exactly once', () => {
  const original = plates()
  const mesh = sheetMesh('plate', { columns: 9, rows: 7, at: (u, v) => [u, v, u * v] })
  const world = { ...original.world, meshes: [mesh] }
  const p = createPacker().pack(freezeFrame({ ...original, world, size: [1920, 1080] }, { time: 0 }))
  function read(data: Float32Array, root: number, stride: number, tag: number, count: number) {
    const seen = new Set<number>()
    const keys: number[] = []
    let first = Infinity
    function visit(row: number) {
      assert(!seen.has(row) && row >= root && (row - root) % 2 === 0)
      seen.add(row)
      const left = data[row * 4 + 3],
        right = data[row * 4 + 7]
      if (left >= 0) {
        assert.notEqual(right, left)
        visit(left)
        visit(right)
      } else {
        const begin = -1 - left
        first = Math.min(first, begin)
        for (let i = 0; i < right; i++) keys.push(data[4 * (begin + i * stride) + tag])
      }
    }
    visit(root)
    assert(seen.size > 3)
    assert.equal(first, root + 2 * seen.size)
    for (const row of seen) assert(row < first)
    assert.deepEqual(
      keys.sort((a, b) => a - b),
      Array.from({ length: count }, (_, i) => i),
    )
    return first
  }
  const placement = read(p.scene, p.scene[0], 4, 12, world.instances.length)
  read(p.geometry, p.scene[placement * 4 + 3], 1, 3, mesh.indices.length / 3)
})
