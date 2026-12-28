import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import {
  createVirtualGeometry,
  openGeometrySource,
  sphereMesh,
  validateWorld,
  type GeometryView,
  type RenderWorld,
} from '../src/host'
import { createScenePack, type SceneSink } from '../src/scene/pack'
import { buildVirtualMesh } from '../src/virtual/builder'

const eyes: GeometryView[] = [
  { camera: { position: [0, 0, 4], rotation: [0, 0, 0, 1], near: 0.1, fov: 1 }, size: [640, 360] },
]
const world: RenderWorld = {
  id: 'world',
  revision: 10,
  meshes: [],
  textures: [],
  lights: [],
  environment: {},
  surfaces: [
    { id: 'rock', program: 'standard' },
    { id: 'debug', program: 'standard' },
  ],
  instances: [
    { id: 'ridge', mesh: 'scan', position: [0, 0, 0], surface: 'rock' },
    { id: 'shale', mesh: 'scan', position: [0, 1, 0], surface: 'rock', castShadow: false },
  ],
}
const build = () => buildVirtualMesh(sphereMesh('scan', { segments: 32 }), { leafTriangles: 250 })

test('the host publishes one atomic cut to the regular draw and caster lists, without deferred holes', async () => {
  const { mesh, payloads } = await build()
  const requests: string[] = []
  const source = await openGeometrySource([mesh], async (page) => {
    requests.push(page.id)
    return payloads.get(page.id)!
  })
  assert.deepEqual(requests, ['scan'])
  const stream = createVirtualGeometry(source, { bytes: 1 << 20 })
  const pack = createScenePack()
  const view = {}
  const writes: string[] = []
  const sink: SceneSink = {
    generation: () => 1,
    writeTexture: () => assert.fail('unexpected texture'),
    writeBuffer(id, _offset, _data, later) {
      assert.equal(later, undefined, 'a partial replacement could hide geometry')
      writes.push(id)
    },
  }
  function draw(current: RenderWorld, frame: number, count: number) {
    validateWorld(current)
    pack.sync(current, view, frame)
    pack.flush(sink)
    assert.equal(pack.count('batches'), count)
    for (let i = 0; i < count; i++) {
      assert.deepEqual(pack.table('draws').read(i, 'instanceCount'), [2])
      assert.deepEqual(pack.table('casterDraws').read(i, 'instanceCount'), [1])
    }
    assert.equal(current.instances.length, count * 2)
  }
  const root = stream.resolve(world, eyes, { pixels: 0 })
  assert.equal(root.stats.fallbacks, 2)
  draw(root.world, 0, 1)
  writes.length = 0
  await setImmediate()
  const full = stream.resolve(world, eyes, { pixels: 0 })
  assert.equal(full.stats.selectedTriangles, full.stats.sourceTriangles)
  assert.equal(full.stats.fallbacks, 0)
  assert.equal(new Set(requests).size, mesh.pages.length)
  assert.equal(requests.length, mesh.pages.length)
  assert.ok(full.world.revision > root.world.revision)
  draw(full.world, 1, 4)
  assert.ok(pack.casterChanges(view).length > 0)
  assert.equal(writes.filter((id) => id === 'scene.vertices').length, mesh.pages.length - 1)
  writes.length = 0
  const same = stream.resolve(world, structuredClone(eyes), { pixels: 0 })
  assert.equal(same.world, full.world)
  draw(same.world, 2, 4)
  assert.equal(writes.length, 0)
  const paint = stream.resolve(world, eyes, {
    pixels: 0,
    surfaces: new Map([[full.world.instances[0].mesh, 'debug']]),
  })
  assert.equal(paint.world.instances[0].surface, 'debug')
  assert.equal(world.instances[0].surface, 'rock')
  draw(paint.world, 3, 4)
  assert.ok(!writes.includes('scene.vertices'))
  const reduced = stream.resolve(world, eyes, { pixels: 0, bytes: mesh.pages[0].bytes })
  assert.equal(reduced.stats.resident, 1)
  assert.deepEqual(reduced.world.instances, world.instances)
  draw(reduced.world, 4, 1)
  assert.equal(pack.count('vertices'), source.roots[0].positions.length / 3)
  stream.dispose()
  assert.throws(() => stream.resolve(world, eyes))
})

test('reject ambiguous directories before I/O, and reject conflicting scene ids and geometry budgets', async () => {
  const { mesh, payloads } = await build()
  const [root, ...rest] = mesh.pages
  for (const pages of [
    [root, root, ...rest],
    [{ ...root, children: ['absent'] }, ...rest],
    [{ ...root, children: [root.id] }, ...rest],
    [{ ...root, children: root.children.slice(0, 1) }, ...rest],
    [{ ...root, bytes: NaN }, ...rest],
  ]) {
    let requested = 0
    await assert.rejects(
      openGeometrySource([{ ...mesh, pages }], async () => {
        requested++
        return new Uint8Array()
      }),
    )
    assert.equal(requested, 0)
  }
  const source = await openGeometrySource([mesh], async (page) => payloads.get(page.id)!)
  assert.throws(() => createVirtualGeometry({ ...source, roots: [] }, { bytes: 1 << 20 }))
  const stream = createVirtualGeometry(source, { bytes: 1 << 20 })
  assert.throws(() => stream.resolve({ ...world, meshes: [sphereMesh('scan')] }, eyes))
  assert.throws(() => stream.resolve(world, eyes, { pixels: -1 }))
  assert.throws(() => stream.resolve(world, []))
  assert.throws(() => stream.resolve(world, eyes, { bytes: root.bytes - 1 }))
  stream.dispose()
})

test('an aborted initial load cannot publish its late root', async () => {
  const { mesh, payloads } = await build()
  const abort = new AbortController()
  const opening = openGeometrySource([mesh], async (page) => payloads.get(page.id)!, abort.signal)
  abort.abort()
  await assert.rejects(opening, { name: 'AbortError' })
})

test('GPU feedback drives residency without a CPU cut, respects epochs and combines both eyes', async () => {
  const { mesh, payloads } = await build()
  const requests: string[] = []
  const source = await openGeometrySource([mesh], async (page) => {
    requests.push(page.id)
    return payloads.get(page.id)!
  })
  const stream = createVirtualGeometry(source, { bytes: 1 << 20 })
  const policy = { pixels: 0, path: 'hybrid' } as const
  const resolve = () => stream.resolve(world, eyes, policy)
  const root = resolve()
  const prefix = 'render.geometry.virtual.'
  const report = (epoch: number, score: number) => ({
    metrics: {
      [prefix + 'epoch']: epoch,
      [prefix + 'request.0']: score,
      [prefix + 'frame']: 7,
      [prefix + 'selectedTriangles']: 70,
      [prefix + 'visited']: 12,
      [prefix + 'fallbacks']: 1,
      [prefix + 'rasterCounts.frame']: 6,
      [prefix + 'rasterCounts.triangles']: 21,
      [prefix + 'rasterCounts.pixels']: 45,
      [prefix + 'rasterCounts.requestedTiles']: 8,
      [prefix + 'rasterCounts.activeTiles']: 8,
      [prefix + 'rasterCounts.capacity']: 9,
      [prefix + 'rasterCounts.overflow']: 0,
    },
  })
  const epoch = root.stats.epoch!
  assert.equal(root.stats.feedbackFrame, -1)
  assert.equal(root.world.virtualGeometry?.rasterCandidates.size, 2)
  assert.equal(root.world.virtualGeometry?.raster, true)
  stream.feedback([report(epoch - 1, 10)])
  assert.equal(resolve().world, root.world)
  assert.deepEqual(requests, ['scan'], 'even a forced full cut waits for a genuine GPU request')
  stream.feedback([report(epoch, 0), report(epoch, 10)])
  assert.equal(resolve().stats.feedbackFrame, 7)
  await setImmediate()
  const warm = resolve()
  validateWorld(warm.world)
  assert.deepEqual(requests, ['scan', ...mesh.pages[0].children])
  assert.equal(warm.world.instances.length, 2 * requests.length)
  assert.equal(warm.stats.rasterFrame, 6)
  assert.equal(warm.stats.rasterTriangles, 21)
  assert.equal(warm.stats.rasterPixels, 45)
  assert.deepEqual(warm.stats.rasterTiles, { requested: 8, active: 8, capacity: 9, overflow: false })
  assert.equal(warm.stats.selectedTriangles, 70)
  assert.equal(warm.stats.visited, 12)
  assert.equal(warm.stats.fallbacks, 1)
  assert.equal(resolve().world, warm.world)
  stream.clear()
  const cold = resolve()
  assert.notEqual(cold.stats.epoch, epoch)
  stream.feedback([report(epoch, 10)])
  assert.equal(resolve().stats.feedbackFrame, -1)
  assert.equal(resolve().stats.pending, 0)
  const onlyHardware = stream.resolve(world, eyes, { ...policy, path: 'gpu' })
  assert.equal(onlyHardware.world.virtualGeometry?.raster, false)
  assert.notEqual(onlyHardware.stats.epoch, cold.stats.epoch)
  const cpu = stream.resolve(world, eyes, { pixels: Infinity })
  assert.equal(cpu.stats.path, 'cpu')
  assert.equal(cpu.world.virtualGeometry, undefined)
  assert.deepEqual(cpu.world.instances, world.instances)
  stream.dispose()
})

test('a new GPU stream rejects an earlier directory and reserves ids even for nonresident pages', async () => {
  const { mesh, payloads } = await build()
  const source = await openGeometrySource([mesh], async (page) => payloads.get(page.id)!)
  const previous = createVirtualGeometry(source, { bytes: 1 << 20 })
  const next = createVirtualGeometry(source, { bytes: 1 << 20 })
  const policy = { path: 'gpu' } as const
  const { epoch } = previous.resolve(world, eyes, policy).stats
  previous.dispose()
  assert.notEqual(next.resolve(world, eyes, policy).stats.epoch, epoch)
  next.feedback([
    { metrics: { 'render.geometry.virtual.epoch': epoch!, 'render.geometry.virtual.request.0': 8 } },
  ])
  assert.equal(next.resolve(world, eyes, policy).stats.requests, 0)
  const alias = {
    ...world.instances[0],
    id: 'vg/5/ridge/' + mesh.pages[0].children[0],
    mesh: 'ordinary',
  }
  assert.throws(
    () => next.resolve({ ...world, instances: [...world.instances, alias] }, eyes, policy),
    /collides/,
  )
  next.dispose()
})
