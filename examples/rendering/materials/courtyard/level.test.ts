import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import * as T from 'three'
import {
  approach,
  bounds,
  eyeHeight,
  start,
  stopForKey,
  turn,
  views,
  walk,
  type Block,
  type Pose,
} from './level'
import { buildYard } from './yard'
import { surfaces, type SurfaceId } from './surfaces'
import { finishOf, contactField } from './finishes'

const yard = buildYard()
const radius = 0.29

after(() => {
  for (const { geometry } of yard.parts) geometry.dispose()
})

function clear(p: Pose, blocks: Block[]) {
  assert.ok(Math.abs(p.x) < bounds.x - radius)
  assert.ok(p.z > bounds.near + radius && p.z < bounds.far - radius)
  for (const [x, z, w, d] of blocks)
    assert.ok(
      Math.abs(p.x - x) >= w + radius || Math.abs(p.z - z) >= d + radius,
      JSON.stringify({ pose: p, blocker: [x, z, w, d] }),
    )
}

test('The menu, number keys and shared links open the same ten inspection stops', () => {
  const names = Object.keys(views)
  assert.equal(names.length, 10)
  for (const [index, name] of names.entries()) {
    assert.equal(stopForKey(String((index + 1) % 10)), name)
    assert.deepEqual(start(name), views[name])
  }
  for (const invalid of [null, '', '10', '-4', 'constructor']) assert.equal(stopForKey(invalid), '안뜰')
})

test('Every camera preset clears the walls and props; dragging cannot overturn or mutate the saved pose', () => {
  for (const pose of Object.values(views)) {
    assert.ok(Object.values(pose).every(Number.isFinite))
    clear(pose, yard.blocks)
  }
  const initial = start(),
    p = start()
  turn(p, 0.9, 100)
  assert.ok(p.pitch > 0 && p.pitch < Math.PI / 2)
  assert.equal(p.yaw, initial.yaw + 0.9)
  turn(p, 0, -100)
  assert.ok(p.pitch < 0 && p.pitch > -Math.PI / 2)
  assert.deepEqual(initial, start())
})

test('The visible surface at the centre of each stop matches its named material', () => {
  const wanted: Record<string, SurfaceId> = {
    벽돌: 'brick',
    안뜰: 'steel',
    '나무 상자': 'wood',
    '화단 흙': 'soil',
    토분: 'clay',
    귤나무: 'bark',
    '잎과 열매': 'leaf',
    철문: 'steel',
    석재: 'stone',
    천막: 'fabric',
  }
  const material = new T.MeshBasicMaterial({ side: T.DoubleSide })
  const meshes = yard.parts.map(({ id, geometry }) => {
    const mesh = new T.Mesh(geometry, material)
    mesh.name = finishOf(id).source
    return mesh
  })
  const camera = new T.PerspectiveCamera(63, 16 / 9, 0.042, 75)
  const ray = new T.Raycaster()
  try {
    assert.deepEqual(new Set(Object.keys(wanted)), new Set(Object.keys(views)))
    for (const [name, id] of Object.entries(wanted)) {
      const p = views[name]
      assert.ok(p, name)
      camera.position.set(p.x, eyeHeight, p.z)
      camera.rotation.set(p.pitch, -p.yaw, 0, 'YXZ')
      camera.updateMatrixWorld()
      ray.setFromCamera(new T.Vector2(), camera)
      // Intersect every batch, including small leaves, lamps and glass.
      const hit = ray.intersectObjects(meshes, false)[0]
      assert.ok(hit && hit.distance > camera.near && hit.distance < camera.far, name)
      assert.equal(hit.object.name, id, name + ' hit ' + hit.object.name)
    }
  } finally {
    material.dispose()
  }
})

test('Courtyard batches have complete triangle, unit normal and linear color data', () => {
  const ids = new Set(yard.parts.map((p) => p.id))
  assert.equal(ids.size, yard.parts.length)
  assert.deepEqual(ids, new Set([...Object.keys(surfaces), 'floor']))
  assert.equal(finishOf('floor').source, 'stone')
  for (const id of ids) {
    const material = finishOf(id)
    assert.equal(surfaces[material.source].source.source.id, material.source)
    assert.ok(material.extent > 0)
  }
  assert.ok(yard.blocks.length > 0 && yard.bulbs.length > 0)
  for (const [x, z, w, d] of yard.blocks)
    assert.ok([x, z, w, d].every(Number.isFinite) && w > 0 && d > 0)
  for (const bulb of yard.bulbs) assert.ok(bulb.every(Number.isFinite))
  let triangles = 0
  for (const { id, geometry } of yard.parts) {
    const { position, normal, color } = geometry.attributes
    assert.ok(position.count > 0 && position.count % 3 === 0, id)
    triangles += position.count / 3
    for (const channel of [position, normal, color]) {
      assert.equal(channel.count, position.count, id)
      assert.equal(channel.itemSize, 3, id)
      assert.ok(channel.array.every(Number.isFinite), id)
    }
    for (let i = 0; i < normal.count; i++) {
      const n2 = normal.getX(i) ** 2 + normal.getY(i) ** 2 + normal.getZ(i) ** 2
      assert.ok(Math.abs(n2 - 1) < 0.001, id + ' normal')
    }
    assert.ok(
      color.array.every((v) => v >= 0),
      id,
    )
    assert.ok(geometry.boundingSphere && geometry.boundingSphere.radius > 0, id)
  }
  assert.ok(triangles > 0 && triangles < 500_000)
})

test('Movement normalizes diagonals and clamps elapsed time after pausing', () => {
  const p = { x: 0, z: 0, yaw: 0, pitch: 0 }
  walk(p, [], 1, 1, 2, true)
  assert.ok(Math.abs(Math.hypot(p.x, p.z) - 0.47) < 1e-6)
  const at = { ...p }
  walk(p, [], 1, 0, -1)
  assert.deepEqual(p, at)
  walk(p, [], 1, 0, 0.1)
  assert.ok(Math.abs(p.z - at.z + 0.255) < 1e-6)
})

test('Boards, pots, soil and plants keep their own UV orientation when batched', () => {
  const mapped = yard.parts.filter(({ id }) => finishOf(id).coordinates !== 'world')
  assert.deepEqual(
    new Set(mapped.map((p) => p.id)),
    new Set(['clay', 'wood', 'soil', 'bark', 'leaf', 'fruit']),
  )
  for (const { id, geometry } of mapped) {
    const { uv, position } = geometry.attributes
    assert.equal(uv.count, position.count, id)
    assert.equal(uv.itemSize, 2)
    assert.ok(uv.array.every(Number.isFinite), id)
    for (let i = 0; i < uv.count; i += 3) {
      const area =
        (uv.getX(i + 1) - uv.getX(i)) * (uv.getY(i + 2) - uv.getY(i)) -
        (uv.getY(i + 1) - uv.getY(i)) * (uv.getX(i + 2) - uv.getX(i))
      assert.ok(Math.abs(area) > 1e-13, id + ' UV ' + i)
    }
  }
})

test('Contact shade follows the collision footprints without changing the paving material', () => {
  const { data, width, height } = contactField(yard.blocks)
  assert.equal(data.length, width * height)
  const at = (x: number, z: number) =>
    data[
      Math.floor(((z - bounds.near) / (bounds.far - bounds.near)) * height) * width +
        Math.floor(((x + bounds.x) / (2 * bounds.x)) * width)
    ]
  assert.equal(at(0, 0), 255)
  for (const [i, [x, z, w, h]] of yard.blocks.entries()) {
    assert.ok(at(x, z) < 220)
    for (const [u, v, a, b] of yard.blocks.slice(0, i))
      assert.ok(Math.abs(x - u) >= w + a || Math.abs(z - v) >= h + b)
  }
})

test('Sprinting into a wall, gate step or crate cannot cross the front face', () => {
  const run = (x: number, z: number, blocks: Block[]) => {
    const p = { x, z, yaw: 0, pitch: 0 }
    for (let step = 0; step < 40; step++) {
      walk(p, blocks, 1, 0, 0.1, true)
      clear(p, blocks)
    }
    return p.z
  }
  const wall = run(0, 0, [])
  assert.ok(wall <= bounds.near + radius + 0.12)
  const step = run(0, 0, yard.blocks)
  assert.ok(step > wall + 0.12 && step < bounds.near + 1)
  const crate = run(4.64, 0, yard.blocks)
  assert.ok(crate > -2.5 && crate < -2)
})

test('Diagonal sprint resolves the first corner and slides along the other axis', () => {
  const blocks: Block[] = [[1, 0, 0.05, 0.15]]
  const p = { x: 0.58, z: 0.58, yaw: 0, pitch: 0 }
  walk(p, blocks, 1, 1, 0.1, true)
  clear(p, blocks)
  assert.ok(p.x > 0.88 && p.z >= 0.44 && p.z < 0.55)
  for (let i = 0; i < 5; i++) {
    walk(p, blocks, 1, 1, 0.1, true)
    clear(p, blocks)
  }
  assert.ok(p.x > 1.5 && p.z < 0.44)
})

test('The same rain duration gives the same wetness at different frame rates and eventually dries', () => {
  const advance = (value: number, target: number, hz: number, seconds: number) => {
    for (let n = 0; n < hz * seconds; n++) {
      value = approach(value, target, 1 / hz)
      assert.ok(value >= 0 && value <= 1)
    }
    return value
  }
  for (const hz of [20, 60, 120]) {
    const wet = advance(0, 1, hz, 1)
    assert.ok(Math.abs(wet - 0.64) < 1e-10)
    assert.equal(advance(wet, 1, hz, 1), 1)
    const drying = advance(1, 0, hz, 1)
    assert.ok(Math.abs(drying - 0.67) < 1e-10)
    assert.equal(advance(drying, 0, hz, 3), 0)
  }
  assert.equal(approach(0.21, 0.8, 0), 0.21)
  assert.equal(approach(0.6, 0.6, 300), 0.6)
})
