import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import * as T from 'three/webgpu'
import { surfaceIndex, type SurfaceCamera } from '../src/continuous/surfaces'

function near(actual: readonly number[] | undefined, expected: readonly number[]) {
  assert.ok(actual)
  assert.equal(actual.length, expected.length)
  expected.forEach((v, i) =>
    assert.ok(Math.abs(actual[i] - v) < 1e-6, `coordinate ${i}: ${actual[i]} instead of ${v}`),
  )
}

function lens(x = 0, y = 0, z = 8, aspect = 1, zoom = 1) {
  const camera = new T.PerspectiveCamera(90, aspect, 0.1, 100)
  camera.position.set(x, y, z)
  camera.zoom = zoom
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld(true)
  return camera
}

function pickRay(camera: SurfaceCamera, u: number, v: number) {
  const ray = new T.Raycaster()
  ray.setFromCamera(new T.Vector2(2 * u - 1, 1 - 2 * v), camera)
  return ray
}

// The two faces meet on x=y. Keep both sample points off the shared edge, and
// offset the plane in local Z to catch an implementation that only inverts XY.
function panel() {
  const geometry = new T.BufferGeometry()
  geometry.setAttribute(
    'position',
    new T.Float32BufferAttribute([-1, -1, 0.25, 1, -1, 0.25, 1, 1, 0.25, -1, 1, 0.25], 3),
  )
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  return geometry
}

function fixture(t: TestContext, geometry = panel()) {
  const material = new T.MeshBasicMaterial()
  const surfaces = surfaceIndex()
  t.after(() => {
    surfaces.clear()
    geometry.dispose()
    material.dispose()
  })
  return { geometry, material, surfaces }
}

function commitInstances(mesh: T.InstancedMesh) {
  mesh.instanceMatrix.needsUpdate = true
  mesh.computeBoundingSphere()
  mesh.updateWorldMatrix(true, false)
}

test('a real triangle keeps its local point through camera translation, zoom and a moved mesh', (t) => {
  const { geometry, material, surfaces } = fixture(t)
  const mesh = new T.Mesh(geometry, material)
  mesh.position.set(1, -0.5, 1.75)
  mesh.updateMatrixWorld(true)
  const camera = lens(0, 0, 10, 2)
  const ray = pickRay(camera, 0.515625, 0.515625)
  assert.equal(surfaces.pick(ray), undefined)
  surfaces.register(mesh, [{ id: 'entry.sign', label: '입구 안내판' }])
  const anchor = surfaces.pick(ray)
  assert.ok(anchor)
  assert.deepEqual([anchor.id, anchor.label, anchor.triangle], ['entry.sign', '입구 안내판', 1])
  near(anchor.local, [-0.5, 0.25, 0.25])
  near(anchor.world, [0.5, -0.25, 2])
  const original = structuredClone(anchor)

  // With a 90° vertical field of view, the half-height is depth / zoom.
  // Half-width is twice that for this camera. Surface coordinates start at the top left.
  near(surfaces.project(camera, anchor), [0.515625, 0.515625])
  camera.fov = (360 * Math.atan(0.5)) / Math.PI
  camera.updateProjectionMatrix()
  near(surfaces.project(camera, anchor), [0.53125, 0.53125])
  const moved = lens(2, 1, 10, 2, 2)
  near(surfaces.project(moved, anchor), [0.40625, 0.65625])
  mesh.position.set(1.25, 0.5, -0.25)
  mesh.rotation.z = Math.PI / 2
  mesh.updateMatrixWorld(true)
  near(surfaces.project(moved, anchor), [0.45, 0.6])
  const updated = surfaces.pick(pickRay(moved, 0.45, 0.6))
  assert.ok(updated)
  near(updated.world, [1, 0, 0])
  near(updated.local, anchor.local)
  assert.deepEqual(anchor, original)
})

test('one shared material resolves each occurrence through instance, mesh and ancestor transforms', (t) => {
  const { geometry, material, surfaces } = fixture(t)
  const hall = new T.Group()
  const tiles = new T.InstancedMesh(geometry, material, 2)
  t.after(() => tiles.dispose())
  hall.position.set(1, -0.5, -2)
  hall.rotation.z = Math.PI / 2
  hall.scale.set(1, 2, 2)
  hall.add(tiles)
  tiles.position.set(-0.5, 1, -0.5)
  const place = (x: number, y: number, z: number, angle: number) =>
    new T.Matrix4()
      .makeRotationZ(angle)
      .scale(new T.Vector3(2, 1, 2))
      .setPosition(x, y, z)
  tiles.setMatrixAt(0, place(2, 0, 0, Math.PI / 2))
  tiles.setMatrixAt(1, place(-2, 0, 0, Math.PI / 2))
  hall.updateMatrixWorld(true)
  commitInstances(tiles)
  const targets = [
    { id: 'stairs.first', label: '첫 번째 디딤판' },
    { id: 'stairs.second', label: '두 번째 디딤판' },
  ]
  surfaces.register(tiles, targets)
  const camera = lens()
  const first = surfaces.pick(pickRay(camera, 0.4, 0.425))
  const second = surfaces.pick(pickRay(camera, 0.55, 0.6625))
  assert.ok(first && second)
  assert.deepEqual([first.id, first.label, first.triangle], ['stairs.first', '첫 번째 디딤판', 0])
  assert.deepEqual([second.id, second.label, second.triangle], ['stairs.second', '두 번째 디딤판', 1])
  near(first.local, [0.25, -0.5, 0.25])
  near(first.world, [-2, 1.5, -2])
  near(second.local, [-0.5, 0.25, 0.25])
  near(second.world, [1, -3.25, -2])
  const saved = structuredClone(first)
  tiles.setMatrixAt(0, place(1, 1, -1, -Math.PI / 2))
  commitInstances(tiles)
  // Reusing the original local point gives (-2,-0.5,-4), at depth 12.
  near(surfaces.project(camera, first), [5 / 12, 25 / 48])
  near(surfaces.project(camera, second), [0.55, 0.6625])
  hall.position.x += 1
  hall.updateMatrixWorld(true)
  near(surfaces.project(camera, first), [11 / 24, 25 / 48])
  near(surfaces.project(camera, second), [0.6, 0.6625])
  assert.deepEqual(first, saved)
})

test('nearer instances hide a pin, and rotating the same solid can hide its own original face', (t) => {
  const { geometry, material, surfaces } = fixture(t, new T.BoxGeometry(2, 2, 2))
  const posts = new T.InstancedMesh(geometry, material, 2)
  t.after(() => posts.dispose())
  posts.setMatrixAt(0, new T.Matrix4().makeTranslation(0, 0, -1))
  const move = (x: number) => {
    posts.setMatrixAt(1, new T.Matrix4().makeTranslation(x, 0, 2))
    commitInstances(posts)
  }
  move(4)
  surfaces.register(posts, [
    { id: 'back', label: '뒤 기둥' },
    { id: 'front', label: '앞 기둥' },
  ])
  const camera = lens()
  const ray = pickRay(camera, 0.52, 0.51)
  const anchor = surfaces.pick(ray)
  assert.ok(anchor)
  assert.equal(anchor.id, 'back')
  near(anchor.world, [0.32, -0.16, 0])
  move(0)
  assert.equal(surfaces.pick(ray)?.id, 'front')
  assert.equal(surfaces.project(camera, anchor), undefined)
  move(4)
  near(surfaces.project(camera, anchor), [0.52, 0.51])
  posts.setMatrixAt(0, new T.Matrix4().makeRotationY(Math.PI).setPosition(0, 0, -1))
  commitInstances(posts)
  assert.equal(surfaces.project(camera, anchor), undefined)
})

test('only registered, visible points inside the camera frustum can be displayed', (t) => {
  const { geometry, material, surfaces } = fixture(t)
  const mesh = new T.Mesh(geometry, material)
  mesh.position.z = -0.25
  mesh.updateMatrixWorld(true)
  surfaces.register(mesh, [{ id: 'plaque', label: '명판' }])
  const camera = lens()
  const ray = pickRay(camera, 0.515625, 0.53125)
  const anchor = surfaces.pick(ray)
  assert.ok(anchor)
  near(anchor.world, [0.25, -0.5, 0])
  near(surfaces.project(camera, anchor), [0.515625, 0.53125])
  assert.equal(surfaces.project(lens(0, 0, -3), anchor), undefined)
  assert.equal(surfaces.project(lens(20, 0, 8), anchor), undefined)
  assert.equal(surfaces.project(lens(-20, 0, 8), anchor), undefined)
  assert.equal(surfaces.project(lens(0, -20, 8), anchor), undefined)
  assert.equal(surfaces.project(lens(0, 20, 8), anchor), undefined)
  assert.equal(surfaces.project(lens(0.25, -0.5, 0.05), anchor), undefined)
  assert.equal(surfaces.project(lens(0, 0, 101), anchor), undefined)
  assert.equal(surfaces.project(camera, { ...anchor, id: 'removed' }), undefined)
  assert.equal(surfaces.pick(pickRay(camera, 0.95, 0.1)), undefined)
  const group = new T.Group()
  group.add(mesh)
  group.updateMatrixWorld(true)
  group.visible = false
  assert.equal(surfaces.pick(ray), undefined)
  assert.equal(surfaces.project(camera, anchor), undefined)
  group.visible = true
  mesh.layers.set(2)
  assert.equal(surfaces.pick(ray), undefined)
  assert.equal(surfaces.project(camera, anchor), undefined)
  mesh.layers.set(0)
  assert.equal(surfaces.pick(ray)?.id, anchor.id)
  material.visible = false
  assert.equal(surfaces.pick(ray), undefined)
  assert.equal(surfaces.project(camera, anchor), undefined)
  material.visible = true
  surfaces.clear()
  assert.equal(surfaces.pick(ray), undefined)
  assert.equal(surfaces.project(camera, anchor), undefined)
})

test('the 258th member of a 513-instance batch keeps its full index and identity after movement', (t) => {
  const { geometry, material, surfaces } = fixture(t)
  const count = 513,
    index = 257
  const panels = new T.InstancedMesh(geometry, material, count)
  t.after(() => panels.dispose())
  const names = Array.from({ length: count }, (_, i) => {
    panels.setMatrixAt(i, new T.Matrix4().makeTranslation((i - index) * 3, 0, -0.25))
    return { id: 'gallery.' + i, label: '전시판 ' + (i + 1) }
  })
  commitInstances(panels)
  surfaces.register(panels, names)
  const camera = lens()
  const anchor = surfaces.pick(pickRay(camera, 0.515625, 0.53125))
  assert.ok(anchor)
  assert.deepEqual([anchor.id, anchor.label], ['gallery.257', '전시판 258'])
  near(anchor.local, [0.25, -0.5, 0.25])
  // Entirely outside the original row's bounding box in Y. Culling must refit too.
  panels.setMatrixAt(index, new T.Matrix4().makeTranslation(1.25, 3, -0.25))
  commitInstances(panels)
  near(surfaces.project(camera, anchor), [0.59375, 0.34375])
  assert.equal(surfaces.pick(pickRay(camera, 0.59375, 0.34375))?.id, anchor.id)
  panels.count = index
  assert.equal(surfaces.project(camera, anchor), undefined)
  assert.equal(surfaces.pick(pickRay(camera, 0.59375, 0.34375)), undefined)
})

test('a cutout leaf blocks a wall pin only where its alpha mask is opaque', (t) => {
  const { geometry, material, surfaces } = fixture(t, new T.PlaneGeometry(2, 2))
  const wall = new T.Mesh(geometry, material)
  wall.updateMatrixWorld(true)
  surfaces.register(wall, [{ id: 'wall', label: '벽체' }])
  const camera = lens()
  const left = pickRay(camera, 0.47, 0.51),
    right = pickRay(camera, 0.53, 0.51)
  const exposed = surfaces.pick(left),
    obscured = surfaces.pick(right)
  assert.ok(exposed && obscured)
  const map = new T.DataTexture(new Uint8Array([0, 100, 0, 0, 0, 100, 0, 255]), 2, 1)
  map.needsUpdate = true
  const leaf = new T.Mesh(geometry, new T.MeshBasicMaterial({ map, alphaTest: 0.5 }))
  t.after(() => {
    leaf.material.dispose()
    map.dispose()
  })
  leaf.position.z = 2
  leaf.updateMatrixWorld(true)
  surfaces.register(leaf, [{ id: 'leaf', label: '잎' }])
  assert.equal(surfaces.pick(left)?.id, 'wall')
  assert.equal(surfaces.pick(right)?.id, 'leaf')
  near(surfaces.project(camera, exposed), [0.47, 0.51])
  assert.equal(surfaces.project(camera, obscured), undefined)
  leaf.material.visible = false
  assert.equal(surfaces.pick(right)?.id, 'wall')
  near(surfaces.project(camera, obscured), [0.53, 0.51])
})

test('incomplete and duplicate registrations leave neither the mesh nor its names partly registered', (t) => {
  const { geometry, material, surfaces } = fixture(t)
  const pair = new T.InstancedMesh(geometry, material, 2)
  t.after(() => pair.dispose())
  pair.setMatrixAt(0, new T.Matrix4().makeTranslation(0, 0, -0.25))
  pair.setMatrixAt(1, new T.Matrix4().makeTranslation(3, 0, -0.25))
  commitInstances(pair)
  const a = { id: 'a', label: '주출입구' },
    b = { id: 'b', label: '비상구' }
  assert.throws(() => surfaces.register(pair, [a]), /surface.batch/)
  assert.throws(() => surfaces.register(pair, [a, a]), /surface.identity/)
  const ray = pickRay(lens(), 0.515625, 0.53125)
  assert.equal(surfaces.pick(ray), undefined)
  surfaces.register(pair, [a, b])
  assert.throws(() => surfaces.register(pair, [a, b]), /surface.batch/)
  assert.throws(() => surfaces.register(new T.Mesh(geometry, material), [a]), /surface.identity/)
  assert.equal(surfaces.pick(ray)?.id, 'a')
})

test('parallel rays originate off axis, ignore the near slice and distinguish world from object pins', (t) => {
  const { surfaces, geometry, material } = fixture(t)
  const camera = new T.OrthographicCamera(-8, 8, 4, -4, 2, 12)
  camera.position.z = 8
  camera.updateMatrixWorld(true)
  const location = [6, -1, 0]
  const pixel = [0.875, 0.625] as const
  near(surfaces.projectWorld(camera, location), pixel)
  for (const p of [
    [6, -1, 7],
    [6, -1, -5],
    [9, 0, 0],
    [0, 5, 0],
    [0, 0],
    [NaN, 0, 0],
  ])
    assert.equal(surfaces.projectWorld(camera, p), undefined)
  const plaque = new T.Mesh(geometry, material)
  plaque.position.set(6, -1, -0.25)
  plaque.updateMatrixWorld(true)
  surfaces.register(plaque, [{ id: 'wall', label: '표지판' }])
  const hit = surfaces.pick(pickRay(camera, ...pixel))
  assert.ok(hit)
  near(surfaces.resolve(hit), location)
  const blocker = new T.Mesh(geometry, material)
  const place = (x: number, y: number, z: number) => {
    blocker.position.set(x, y, z - 0.25)
    blocker.updateMatrixWorld(true)
  }
  surfaces.register(blocker, [{ id: 'leaf', label: '나뭇잎' }])
  place(3, -0.5, 4) // Would occlude an incorrect ray from the centre of the camera.
  near(surfaces.project(camera, hit), pixel)
  place(6, -1, 7)
  near(surfaces.project(camera, hit), pixel)
  place(6, -1, 2)
  assert.equal(surfaces.project(camera, hit), undefined)
  assert.equal(surfaces.projectWorld(camera, location), undefined)
  near(surfaces.resolve(hit), location)
  plaque.position.x = 0
  plaque.updateMatrixWorld(true)
  near(surfaces.resolve(hit), [0, -1, 0])
  near(surfaces.project(camera, hit), [0.5, 0.625])
  blocker.visible = false
  near(surfaces.projectWorld(camera, location), pixel)
  surfaces.clear()
  assert.equal(surfaces.resolve(hit), undefined)
  near(surfaces.projectWorld(camera, location), pixel)
})

test('world-only points use each camera’s clipping, rotation and occlusion independently', (t) => {
  const { surfaces, material, geometry } = fixture(t, new T.PlaneGeometry(1, 1))
  const camera = new T.OrthographicCamera(-2, 2, 2, -2, 0, 9)
  camera.position.x = 7
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld(true)
  const p = [0, 0.5, -1]
  near(surfaces.projectWorld(camera, p), [0.75, 0.375])
  near(surfaces.projectWorld(lens(), p), [0.5, 0.5 - 0.5 / 18])
  const blocker = new T.Mesh(geometry, material)
  blocker.position.set(2, 0.5, -1)
  blocker.rotation.y = Math.PI / 2
  blocker.updateMatrixWorld(true)
  surfaces.register(blocker, [{ id: 'column', label: '기둥' }])
  assert.equal(surfaces.projectWorld(camera, p), undefined)
  near(surfaces.projectWorld(lens(), p), [0.5, 0.5 - 0.5 / 18])
  blocker.layers.set(1)
  near(surfaces.projectWorld(camera, p), [0.75, 0.375])
  camera.zoom = 1.5
  camera.updateProjectionMatrix()
  near(surfaces.projectWorld(camera, p), [0.875, 0.3125])
})

test('19,837 shuffled occurrences reuse local bounds while the camera and parent move', (t) => {
  const { surfaces, geometry, material } = fixture(t, new T.PlaneGeometry(1, 1))
  const count = 19837
  const mesh = new T.InstancedMesh(geometry, material, count)
  const parent = new T.Group()
  parent.add(mesh)
  parent.scale.set(0.5, 1.5, 2)
  t.after(() => mesh.dispose())
  const targets = Array.from({ length: count }, (_, i) => {
    // Adjacent placements lie on opposite sides of the tested ray.
    const x = i === 0 ? 0 : (i % 2 ? 1 : -1) * 3 * Math.ceil(i / 2)
    mesh.setMatrixAt(i, new T.Matrix4().makeTranslation(x, 0, 0))
    return { id: 'tile.' + i, label: '바닥 타일 ' + i }
  })
  commitInstances(mesh)
  surfaces.register(mesh, targets)
  const camera = lens()
  const ray = pickRay(camera, 0.5, 0.5)
  const hit = surfaces.pick(ray)
  assert.ok(hit)
  assert.equal(hit.id, 'tile.0')
  const original = mesh.getMatrixAt.bind(mesh)
  let reads = 0
  mesh.getMatrixAt = (index, to) => {
    reads++
    return original(index, to)
  }
  for (let i = 0; i < 32; i++) {
    parent.position.x = camera.position.x = i / 8
    parent.updateMatrixWorld(true)
    camera.updateMatrixWorld(true)
    ray.setFromCamera(new T.Vector2(), camera)
    assert.equal(surfaces.pick(ray)?.id, hit.id)
    near(surfaces.project(camera, hit), [0.5, 0.5])
  }
  // Instrument actual instance fetches rather than asserting a wall-time threshold.
  assert.ok(reads <= 32 * 4, 'unexpected broad-phase rescan: ' + reads)
  mesh.setMatrixAt(count - 1, new T.Matrix4().makeTranslation(0, 0, 1))
  mesh.instanceMatrix.needsUpdate = true
  assert.equal(surfaces.pick(ray)?.id, 'tile.' + (count - 1))
  assert.equal(surfaces.project(camera, hit), undefined)
  mesh.count--
  near(surfaces.project(camera, hit), [0.5, 0.5])
})

test('an opaque blocker stops depth queries, while an alpha hole lets a farther instance win', (t) => {
  const { surfaces, geometry, material } = fixture(t, new T.PlaneGeometry(2, 2))
  const mask = new T.DataTexture(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 255]), 2, 1)
  const foliage = new T.MeshBasicMaterial({ map: mask, alphaTest: 0.5 })
  const leaves = new T.InstancedMesh(geometry, foliage, 3)
  leaves.setMatrixAt(0, new T.Matrix4().makeTranslation(-0.3, 0, 1))
  leaves.setMatrixAt(1, new T.Matrix4().makeTranslation(0.3, 0, 2))
  leaves.setMatrixAt(2, new T.Matrix4().makeTranslation(-0.3, 0, 1))
  commitInstances(leaves)
  t.after(() => {
    leaves.dispose()
    foliage.dispose()
    mask.dispose()
  })
  surfaces.register(leaves, [
    { id: 'first', label: '첫 잎' },
    { id: 'near', label: '둘째 잎' },
    { id: 'last', label: '셋째 잎' },
  ])
  const wall = new T.Mesh(geometry, material)
  let visits = 0
  const cast = wall.raycast.bind(wall)
  wall.raycast = (ray, hits) => {
    visits++
    cast(ray, hits)
  }
  surfaces.register(wall, [{ id: 'wall', label: '벽' }])
  const camera = lens(),
    ray = pickRay(camera, 0.5, 0.5)
  assert.equal(surfaces.pick(ray)?.id, 'first')
  visits = 0
  assert.equal(surfaces.projectWorld(camera, [0, 0, 0]), undefined)
  assert.equal(visits, 0)
  foliage.visible = false
  near(surfaces.projectWorld(camera, [0, 0, 0]), [0.5, 0.5])
  assert.equal(visits, 1)
})
