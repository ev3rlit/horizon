import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecordingDevice } from '../src/device/recording'
import type { PipelineDescription } from '../src/device/types'
import { createRenderer, sceneHost } from '../src/host'
import { createPipelineCache } from '../src/host/pipelines'
import { unionOf } from '../src/host/report'
import { createStoragePool, type StorageShape } from '../src/host/storage'
import { createUploads } from '../src/host/uploads'
import { f32, feature, input, lifetime, pass, render, texture, wgsl, write } from '../src/index'
import { basic, camera, run, setup, uniformsOf, world } from './host-kit'

const bufferShape = (
  bytes: number,
  usage: readonly ('storage' | 'indirect')[] = ['storage'],
): StorageShape => ({
  kind: 'buffer',
  copies: 1,
  description: { label: 'data', bytes, words: 4, usage },
})
const textureShape = (width: number, depth = 1): StorageShape => ({
  kind: 'texture',
  copies: 1,
  description: {
    label: 'image',
    format: 'rgba8unorm',
    shape: '2d-array',
    width,
    height: 8,
    depth,
    mips: 1,
    store: false,
    render: false,
  },
})
function parts() {
  const device = createRecordingDevice()
  const pool = createStoragePool(device)
  const owner = {}
  pool.claim('data', owner)
  pool.claim('image', owner)
  return { device, pool, owner, uploads: createUploads(device), encoder: device.begin(1) }
}

test('storage that grows keeps its contents, and storage of another size does not', () => {
  const { device, pool, encoder } = parts()
  const data = pool.ensure('data', bufferShape(64), encoder, true)
  const { generation } = data
  pool.ensure('data', bufferShape(256), encoder, true)
  assert.equal(data.generation, generation)
  assert.deepEqual(
    device.commands.flatMap((item) => (item.kind === 'copyBuffer' ? [item.bytes] : [])),
    [64],
  )
  pool.ensure('data', bufferShape(128), encoder, true)
  assert.equal(data.shape.kind === 'buffer' && data.shape.description.bytes, 256)
  const image = pool.ensure('image', textureShape(8), encoder, true)
  const first = image.generation
  pool.ensure('image', textureShape(8, 4), encoder, true)
  assert.equal(image.generation, first, 'more layers of the same size')
  pool.ensure('image', textureShape(16, 4), encoder, true)
  assert.notEqual(image.generation, first)
  assert.equal(device.live.length, 2)
})

test('storage lives until its last owner lets go', () => {
  const { device, pool, owner, encoder } = parts()
  const other = {}
  pool.claim('data', other)
  pool.ensure('data', bufferShape(64), encoder, false)
  pool.release('data', owner)
  assert.equal(device.live.length, 1)
  pool.release('data', other)
  assert.deepEqual(device.live, [])
  assert.equal(pool.get('data'), null)
})

test('deferred writes are cut to the budget and finish in order', () => {
  const { device, pool, uploads, encoder } = parts()
  const data = pool.ensure('data', bufferShape(256), encoder, false)
  const image = pool.ensure('image', textureShape(8), encoder, false)
  const finished: string[] = []
  uploads.later(data, 0, { kind: 'buffer', offset: 0 }, new Uint8Array(100), () => finished.push('data'))
  const region = { x: 0, y: 0, width: 8, height: 8 }
  uploads.later(image, 0, { kind: 'texture', mip: 0, layer: 0, region }, new Uint8Array(256), () =>
    finished.push('image'),
  )
  assert.equal(uploads.advance(64), 64)
  assert.deepEqual(finished, [])
  uploads.advance(100)
  assert.deepEqual(finished, ['data'])
  uploads.advance(1000)
  assert.deepEqual(finished, ['data', 'image'])
  assert.equal(uploads.pending(), 0)
  assert.equal(uploads.take(), 356)
  const rows = device.commands.flatMap((item) =>
    item.kind === 'writeTexture' ? [[item.region.y, item.region.height]] : [],
  )
  assert.deepEqual(rows, [
    [0, 2],
    [2, 6],
  ])
})

test('a write is never overtaken by an older one that still waits', () => {
  const { device, pool, uploads, encoder } = parts()
  const data = pool.ensure('data', bufferShape(256), encoder, false)
  const finished: string[] = []
  uploads.later(data, 0, { kind: 'buffer', offset: 0 }, new Uint8Array(64), () => finished.push('a'))
  uploads.later(data, 0, { kind: 'buffer', offset: 128 }, new Uint8Array(64), () => finished.push('b'))
  uploads.now(data, 0, { kind: 'buffer', offset: 32 }, new Uint8Array(16))
  assert.deepEqual(finished, ['a'])
  assert.equal(uploads.pending(), 1)
  const offsets = device.commands.flatMap((item) => (item.kind === 'writeBuffer' ? [item.offset] : []))
  assert.deepEqual(offsets, [0, 32])
})

test('writes to storage that was made anew are dropped', () => {
  const { device, pool, owner, uploads, encoder } = parts()
  const data = pool.ensure('data', bufferShape(256), encoder, false)
  uploads.later(data, 0, { kind: 'buffer', offset: 0 }, new Uint8Array(64), () =>
    assert.fail('finished'),
  )
  pool.drop(owner)
  pool.ensure('data', bufferShape(256), encoder, false)
  uploads.advance(1000)
  assert.equal(uploads.pending(), 0)
  assert.equal(device.commands.filter((item) => item.kind === 'writeBuffer').length, 0)
})

test('a pipeline that arrives after its last user left is released', async () => {
  const { device, view } = setup()
  const main = await view()
  const found: PipelineDescription[] = []
  const spy = {
    ...device,
    createPipeline: async (item: PipelineDescription) => (found.push(item), device.createPipeline(item)),
  }
  const renderer = createRenderer({ device: spy })
  const other = await renderer.view({ id: 'o', world: world(), document: basic, camera, size: [8, 8] })
  main.dispose()
  other.dispose()
  assert.deepEqual(device.live, [])
  const cache = createPipelineCache(device)
  const [description] = found
  const first = cache.acquire(description)
  assert.equal(cache.acquire(description), first)
  cache.release(description)
  cache.release(description)
  await first
  await Promise.resolve()
  assert.deepEqual(device.live, [])
  const { hits, misses, live } = cache.statistics()
  assert.deepEqual({ hits, misses, live }, { hits: 1, misses: 1, live: 0 })
})

test('overlapping passes are not added up', () => {
  const timing = (begin: number, end: number) => ({ label: 'a', milliseconds: end - begin, begin, end })
  assert.equal(unionOf([timing(0, 2), timing(1, 3), timing(5, 6)]), 4)
  assert.equal(unionOf([]), null)
  assert.equal(unionOf([timing(0, 1), { ...timing(1, 2), milliseconds: null }]), null)
})

test('the scene module answers for camera, sun, weather and time', async () => {
  const ids = {
    seconds: 'time.seconds',
    fov: 'camera.fov',
    ev: 'camera.ev100',
    rain: 'weather.rain',
    moisture: 'environment.moisture',
    lights: 'scene.lights.count',
  }
  const document = render.define(
    'inputs',
    feature(
      'test',
      { category: 'test', description: 'Test.' },
      texture('test.color', { format: 'rgba8unorm', lifetime: lifetime.frame() }),
      pass.image('test.fill', {
        effect: true,
        writes: [write('test.color', { as: 'color' })],
        uniforms: {
          ...Object.fromEntries(
            Object.entries(ids).map(([name, id]) => [
              name,
              name === 'lights' ? { type: 'u32' as const, value: input(id) } : f32(input(id)),
            ]),
          ),
          sun: { type: 'vec3f', value: input('sun.direction') },
          lux: { type: 'vec3f', value: input('sun.illuminance') },
        },
        program: wgsl`
          fn kernel(id: vec3u) -> Out {
            let a = u.seconds + u.fov + u.ev + u.rain + u.moisture + f32(u.lights);
            return Out(vec4f(u.sun + u.lux, a));
          }
        `,
      }),
    ),
  )
  const { view, work } = setup({ modules: [sceneHost()] })
  const main = await view({
    document,
    world: world('w', {
      environment: { 'weather.rain': 0.5 },
      lights: [
        {
          kind: 'directional',
          id: 'sun',
          direction: [0, -2, 0],
          color: [1, 0.5, 0.25],
          illuminance: 1000,
        },
        { kind: 'point', id: 'lamp', position: [0, 1, 0], color: [1, 1, 1], candela: 10, range: 5 },
      ],
    }),
  })
  run(main, 1, 30)
  const values = uniformsOf(work('test.fill')[0])
  assert.deepEqual(values.seconds, [0.5])
  assert.ok(Math.abs(values.fov[0] - camera.fov) < 1e-6)
  // f/16, 1/125 s and ISO 100 are EV 15.
  assert.ok(Math.abs(values.ev[0] - Math.log2(256 * 125)) < 1e-5)
  assert.deepEqual(values.rain, [0.5])
  assert.deepEqual(values.moisture, [0])
  assert.deepEqual(values.lights, [1], 'the sun is not in the list')
  assert.deepEqual(
    values.sun.map((x) => x + 0),
    [0, 1, 0],
  )
  assert.deepEqual(values.lux, [1000, 500, 250])
})
