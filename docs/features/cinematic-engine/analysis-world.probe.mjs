// From the repo root: node --import tsx --test --test-reporter=spec docs/features/cinematic-engine/analysis-world.probe.mjs
// Set WORLD_PROBE=package to check the built everlight-engine exports against the same cases.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '../../../packages/rendering/src/device/recording.ts'
import { createStoragePool } from '../../../packages/rendering/src/host/storage.ts'
import { createUploads } from '../../../packages/rendering/src/host/uploads.ts'
import { loadGltfResult } from '../../../packages/rendering/src/host/index.ts'

const built = process.env.WORLD_PROBE === 'package'
const entry = name => import(built ? 'everlight-engine/' + name
  : '../../../packages/engine/src/' + name + '/index.ts')
const { game, entity, component, when, event, increment, emit, ref } = await entry('composition')
const { compileWorlds } = await entry('worlds')
const { compileStreaming, grid, meters, chunk, asset, streaming } = await entry('streaming')
const { memoryStore } = await entry('persistence')
const ride = game(entity('Bike', component('seated', 0), component('privateRoute', 29),
  when(event('board'), increment('seated', 1), emit('accepted', 1))))
const seat = ref('Bike', 'seated')
const spec = { id: 'preview', camera: 'rear', target: 'texture', assets: [] }
const world = () => compileWorlds({
  version: 1, definitions: [{ id: 'trip', game: ride, assets: ['paint'] }],
})
const unwrap = r => {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const code = name => e => e.data?.code === name

test('W2 · two sessions can still compete for one save slot', async t => {
  const road = compileStreaming(streaming('Road', grid(meters(64)),
    chunk('east', 0, 0, ride), chunk('west', -1, 0, asset('garage'))))
  const store = memoryStore()
  const live = road.open(store)
  const preview = road.open(store)
  try {
    unwrap(await live.focus(0, 0))
    const east = unwrap(live.get('east'))
    unwrap(east.send('board'))
    assert.equal(unwrap(east.read(seat)), 1)
    const savedBefore = unwrap(east.snapshot())
    assert.deepEqual(unwrap(road.inspect()).streaming.deferred, [{ chunk: 'west', asset: 'garage' }])
    assert.deepEqual(unwrap(road.select(-0.25, 0)), ['west'])
    assert.equal((await live.focus(-0.25, 0)).error.code, 'stream.loader')
    assert.equal(unwrap(store.read('stream.Road/east')), null)
    assert.deepEqual(unwrap(east.snapshot()), savedBefore)

    // Deliberately give the preview a writer. Merely using a second session doesn't isolate storage.
    unwrap(await preview.focus(0, 0))
    const previewEast = unwrap(preview.get('east'))
    assert.equal(unwrap(previewEast.read(seat)), 0)
    unwrap(await preview.suspend())
    const saved = unwrap(store.read('stream.Road/east'))
    assert.equal(saved.revision, 1)
    assert.equal(previewEast.read(seat).error.code, 'stream.stale')
    const conflict = await live.suspend()
    assert.equal(conflict.error.code, 'save.conflict')
    assert.deepEqual(live.active, ['east'])
    assert.deepEqual(unwrap(east.snapshot()), savedBefore)
    assert.deepEqual(unwrap(store.read('stream.Road/east')), saved)
    t.diagnostic(JSON.stringify({ built, slot: 'stream.Road/east', revision: saved.revision,
      liveSeated: unwrap(east.read(seat)), result: conflict.error.code }))
  } finally { unwrap(preview.discard()); unwrap(live.discard()) }
})

test('W3 · isolated actions can be inspected but cannot mount a live view', async t => {
  const live = world().create()
  try {
    const h = live.instantiate('trip', 'rider', 71)
    live.start(h)
    const delivered = []
    live.subscribe(h, e => delivered.push(e.output.name))
    const original = live.snapshot(h)
    const branch = live.fork(original, 'recut')
    live.post(branch, 'board')
    live.step(branch, 1)
    assert.equal(live.read(branch, seat), 1)
    assert.equal(live.read(h, seat), 0)
    const requests = live.requests(branch).map(r => r.output.name)
    assert.deepEqual(requests, ['accepted'])
    assert.deepEqual(delivered, [])
    await assert.rejects(live.openView(branch, spec, () => assert.fail('unexpected mount')), code('world.isolated'))
    assert.deepEqual(live.snapshot(h), original)
    live.post(h, 'board')
    live.advance(1 / 60)
    assert.deepEqual(delivered, ['accepted'])
    const advanced = live.snapshot(h)
    const invalid = { ...original, clock: { ...original.clock, steps: 1 } }
    assert.throws(() => live.restore(invalid, 'rider', h), e => code('world.snapshot')(e)
      && e.data.context.committed === false)
    assert.deepEqual(live.snapshot(h), advanced)
    const replaced = live.restore(original, 'rider', h)
    assert.deepEqual(live.snapshot(replaced), original)
    assert.throws(() => live.read(h, seat), code('world.stale'))
    assert.deepEqual(delivered, ['accepted'])
    t.diagnostic(JSON.stringify({ requests, mounted: false, deliveredAfterLiveInput: delivered }))
  } finally { live.close() }
})

test('W4 · an unportable processor blocks the save before invoking its hook', () => {
  let invoked = 0
  const extension = {
    id: 'Tracker', version: 1,
    link: () => ({
      dependencies: { reads: [], writes: [], emits: [] },
      open: () => ({ api: {}, save() { invoked++; return {} }, dispose() {} }),
    }),
  }
  const scene = { ...ride, processors: [{ id: 'Tracker', version: 1, parameters: {} }] }
  const live = compileWorlds({ version: 1, definitions: [{ id: 'trip', game: scene }] },
    { processors: [extension] }).create()
  try {
    const h = live.instantiate('trip', 'rider')
    live.start(h)
    const before = live.inspect(h)
    assert.throws(() => live.snapshot(h), e => code('world.unsupported')(e)
      && e.data.context.system === 'Tracker' && e.data.context.committed === false)
    assert.equal(invoked, 0)
    assert.deepEqual(live.inspect(h), before)
  } finally { live.close() }
})

test('W5 · one asset ID reuses the first value while leased, even if the host changed', async t => {
  let revision = 1
  const loaded = [], released = [], drawn = []
  const live = world().create({
    async load(name) {
      const value = { name, revision }
      loaded.push(value.revision)
      return { value, release() { released.push(value.revision) } }
    },
  })
  try {
    const h = live.instantiate('trip', 'rider')
    live.start(h)
    const before = live.snapshot(h)
    const open = (id, key = 'paint') => live.openView(h, { ...spec, id, assets: [key] }, assets => ({
      draw(frame) { drawn.push([assets.get(key).revision, frame.values['Bike.privateRoute']]) },
      dispose() {},
    }))
    await assert.rejects(open('unknown', 'unlisted'), code('world.asset'))
    assert.deepEqual(loaded, [])
    const first = await open('player')
    revision = 2
    const next = await open('editor')
    assert.deepEqual([live.stats().views, live.stats().references, live.stats().resources], [2, 2, 1])
    live.render(first)
    live.closeView(first)
    assert.deepEqual(released, [])
    live.render(next)
    assert.deepEqual(loaded, [1])
    live.closeView(next)
    assert.deepEqual(released, [1])
    const fresh = await open('editor')
    assert.throws(() => live.render(next), code('world.stale'))
    live.render(fresh)
    live.closeView(fresh)
    assert.deepEqual(loaded, [1, 2])
    assert.deepEqual(released, [1, 2])
    // This is an ordinary component, not a field marked private by the engine.
    assert.deepEqual(drawn, [[1, 29], [1, 29], [2, 29]])
    assert.deepEqual(live.snapshot(h), before)
    t.diagnostic(JSON.stringify({ loaded, released, drawn }))
  } finally { live.close() }
})

test('W6 · recording device distinguishes storage lifetime from upload budget', t => {
  const device = createRecordingDevice()
  const pool = createStoragePool(device)
  const uploads = createUploads(device)
  const encoder = device.begin(1)
  const player = {}, editor = {}
  const shape = bytes => ({ kind: 'buffer', copies: 1,
    description: { label: 'tile', bytes, words: 4, usage: ['storage'] } })
  try {
    pool.claim('tile', player)
    pool.claim('tile', editor)
    const storage = pool.ensure('tile', shape(48), encoder, false)
    const generation = storage.generation
    const finished = []
    uploads.later(storage, 0, { kind: 'buffer', offset: 0 }, new Uint8Array(48), () => finished.push(generation))
    const spent = uploads.advance(1)
    assert.equal(spent, 4)
    pool.release('tile', player)
    assert.equal(storage.alive, true)
    pool.ensure('tile', shape(64), encoder, false)
    assert.notEqual(storage.generation, generation)
    assert.equal(uploads.advance(128), 0)
    assert.equal(uploads.pending(), 0)
    assert.deepEqual(finished, [])
    assert.equal(uploads.take(), 4)
    pool.release('tile', editor)
    assert.equal(device.live.length, 0)
    t.diagnostic(JSON.stringify({ budget: 1, spent, generation, nextGeneration: storage.generation, finished }))
  } finally { pool.clear() }
})

test('W7 · an external buffer used by another glTF scene is fetched before scene selection', async t => {
  const triangle = new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer)
  const source = JSON.stringify({
    asset: { version: '2.0' }, scenes: [{}, { nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ uri: 'garage.bin', byteLength: triangle.byteLength }],
    bufferViews: [{ buffer: 0, byteLength: triangle.byteLength }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
  })
  const missing = await loadGltfResult(source, { scene: 0 })
  assert.equal(missing.error.code, 'render.gltfExternal')
  assert.deepEqual(missing.error.path, ['buffers', 0, 'uri'])
  const reads = []
  const load = async uri => { reads.push(uri); return triangle }
  const empty = unwrap(await loadGltfResult(source, { scene: 0, load }))
  assert.deepEqual(reads, ['garage.bin'])
  assert.equal(empty.instances.length, 0)
  const full = unwrap(await loadGltfResult(source, { scene: 1, load }))
  assert.deepEqual(reads, ['garage.bin', 'garage.bin'])
  assert.equal(full.instances.length, 1)
  t.diagnostic(JSON.stringify({ reads, instances: [empty.instances.length, full.instances.length] }))
})
