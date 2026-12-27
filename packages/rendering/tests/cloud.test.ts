import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { createRecordingDevice } from '../src/device/recording'
import {
  atmosphere,
  bilinearResolve,
  cloudDome,
  cloudHost,
  cloudLayer,
  cloudShadows,
  cloudView,
  declareField,
  fields,
  frame,
  groundFog,
  imageBasedLighting,
  lightingSlots,
  mediumMarch,
  present,
  simpleToneMap,
  skyComposite,
  skySlots,
  terrainSlots,
} from '../src/features'
import { blockOrder } from '../src/features/cloud/view'
import { weatherBands } from '../src/features/cloud/weather'
import { createRenderer, sceneHost } from '../src/host'
import type { HostContext } from '../src/host/types'
import { compilePlan, render, type DocumentPart } from '../src/index'
import { followedSlab, lobedSlab } from './cloud-reference'
import { cameraAt, land, skyWorld } from './gpu/atmosphere.experiments'

const documentOf = (...parts: readonly DocumentPart[]) =>
  render.define(
    'clouds',
    frame(),
    lightingSlots(),
    skySlots(),
    skyComposite(),
    land(0),
    bilinearResolve(),
    simpleToneMap(),
    present(),
    ...parts,
  )
const planOf = (...parts: readonly DocumentPart[]) =>
  compilePlan(documentOf(...parts), createRecordingDevice().capabilities)

describe('light in clouds', () => {
  test('every cached weather corner maps to the same lattice point including wrap', () => {
    let count = 0
    for (const { width, period, first, rows, planes } of weatherBands) {
      for (let row = 0; row < rows; row++)
        for (let x = 0; x < width; x++) {
          const tile = Math.floor(x / period) + Math.floor(row / period) * (width / period)
          const layer = planes[Math.floor(tile / 2)]
          const absoluteZ = layer + Number(period === 256) + (tile & 1)
          const expectedZ =
            Math.floor(Math.fround(layer + Math.fround(0.31 * (period / 64)))) + (tile & 1)
          assert.equal(absoluteZ, expectedZ)
          const col = 2 * planes.indexOf(layer) * period
          // The final interpolation looks up the next x/y cell across the seam.
          const u = (col % width) + (tile & 1) * period + (((x % period) + period) & (period - 1))
          const v = first + Math.floor(col / width) * period + (((row % period) + period) & (period - 1))
          assert.equal(v * width + u, count++)
        }
    }
    assert.equal(count * 16, 10.5 * 1024 ** 2)
  })

  for (const compute of [true, false])
    test(`weather map keeps its last complete capture between ticks, compute ${compute}`, async () => {
      const device = createRecordingDevice({ compute })
      const renderer = createRenderer({ device, modules: [sceneHost(), cloudHost()] })
      try {
        const view = await renderer.view({
          id: 'weatherCadence',
          document: documentOf(cloudLayer({ weatherHz: 4 }), cloudView()),
          size: [64, 64],
          world: skyWorld(40, 0, { 'weather.wind': [9, 0, 4], 'weather.cloudCoverage': 0.36 }),
          camera: cameraAt(2, 0, 10),
        })
        const refreshed: number[] = []
        for (let i = 0; i <= 30; i++) {
          view.render({ time: i / 60, delta: i ? 1 / 60 : 0 })
          const ran = view
            .inspect()
            .passes.filter((p) => p.state === 'ran')
            .map((p) => p.pass)
          assert.ok(ran.includes('cloud.trace'))
          if (ran.includes('cloud.map')) refreshed.push(i)
        }
        assert.deepEqual(refreshed, [0, 15, 30])
      } finally {
        renderer.dispose()
        assert.deepEqual(device.live, [])
        device.dispose()
      }
    })

  for (const compute of [true, false])
    test(`cached weather keeps the noise update only, compute ${compute}`, async () => {
      const device = createRecordingDevice({ compute })
      const renderer = createRenderer({ device, modules: [sceneHost(), cloudHost()] })
      try {
        const document = documentOf(cloudLayer({ cacheWeatherGradients: true }), cloudView())
        const plan = compilePlan(document, device.capabilities)
        const cache = plan.resources.find((v) => v.resource.id === 'cloud.gradients')!
        assert.deepEqual(cache.writers, ['cloud.gradients'])
        assert.deepEqual(cache.readers, ['cloud.map'])
        assert.ok(
          !planOf(cloudLayer(), cloudView()).resources.some((v) => v.resource.id === 'cloud.gradients'),
        )
        const view = await renderer.view({
          id: 'weather',
          document,
          size: [64, 64],
          world: skyWorld(40, 0, { 'weather.wind': [3, 0, 2], 'weather.cloudCoverage': 0.45 }),
          camera: cameraAt(2, 0, 10),
        })
        for (let i = 0; i < 3; i++) {
          if (i === 2)
            await view.update({
              world: {
                ...skyWorld(40, 0, { 'weather.wind': [-6, 0, 4], 'weather.cloudCoverage': 0.6 }),
                revision: 2,
              },
            })
          view.render({ time: i / 60, delta: i ? 1 / 60 : 0 })
          const ran = view
            .inspect()
            .passes.filter((p) => p.state === 'ran')
            .map((p) => p.pass)
          assert.ok(ran.includes('cloud.map'))
          assert.equal(ran.includes('cloud.gradients'), i === 0)
          if (!i) assert.ok(ran.indexOf('cloud.gradients') < ran.indexOf('cloud.map'))
        }
      } finally {
        renderer.dispose()
        assert.deepEqual(device.live, [])
        device.dispose()
      }
    })

  test('three lobes stand for paths of all lengths', () => {
    const errors: number[] = []
    for (const depth of [1, 4, 16, 64])
      for (const sun of [0.3, 0.9])
        for (const [cosine, around] of [
          [0.9, 1],
          [0.5, 2.8],
          [-0.9, 1],
          [-0.5, 0.3],
        ]) {
          const level = Math.sqrt(1 - cosine * cosine)
          const view = [level * Math.cos(around), cosine, level * Math.sin(around)] as const
          const exact = followedSlab({ depth, sun, view }, depth > 20 ? 1500 : 5000)
          // Light below a fiftieth of what a white wall sends does not show.
          errors.push(Math.log((lobedSlab({ depth, sun, view }) + 0.02) / (exact + 0.02)))
        }
    const error = Math.sqrt(errors.reduce((sum, value) => sum + value ** 2, 0) / errors.length)
    assert.ok(error < 0.45, `the logarithm is off by ${error}`)
  })
})

describe('clouds', () => {
  test('fields say what the weather is', () => {
    const drift = fields.multiply(fields.input('cloud.drift', 2), -1)
    const coverage = fields.shift(fields.smooth(fields.fbm({ size: 5000 }), -1, 1), drift)
    const { modules, passes } = planOf(
      cloudLayer(),
      cloudView(),
      declareField('cloud.coverage', coverage, { range: [0, 1], space: 'world-xz' }),
    )
    assert.ok(modules.some((item) => item.fills === 'cloud.coverage'))
    assert.ok(passes.some((item) => item.pass.id === 'cloud.map'))
  })
  test('light surfaces through the capture of the sky', () => {
    const { passes } = planOf(
      ...[cloudLayer(), cloudShadows(), cloudDome(), cloudView(), atmosphere()],
      imageBasedLighting(),
    )
    const ids = passes.map((item) => item.pass.id)
    assert.ok(ids.includes('cloud.dome'))
    assert.ok(ids.indexOf('cloud.dome') < ids.indexOf('lighting.sky'), ids.join(' '))
  })
  test('every pixel of a block has its turn, far from the one before', () => {
    for (const stride of [1, 2, 3, 4]) {
      const order = blockOrder(stride)
      assert.equal(new Set(order.map(String)).size, stride * stride)
      assert.deepEqual(order[0], [0, 0])
    }
    const [a, b] = blockOrder(4)
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) >= 2)
  })
  test('the wind carries them the same way however often a view draws', async () => {
    const driftAfter = async (frames: number, change = false) => {
      const device = createRecordingDevice()
      const clouds = cloudHost()
      let drift: readonly number[] = []
      const watched = (context: HostContext) =>
        (drift = clouds.inputs!['cloud.drift'](context) as number[])
      const inputs = { ...clouds.inputs, 'cloud.drift': watched }
      const renderer = createRenderer({ device, modules: [sceneHost(), { ...clouds, inputs }] })
      const world = (speed: number, revision: number) => ({
        ...skyWorld(40, 0, { 'weather.wind': [speed, 0, 2], 'weather.cloudCoverage': 0.5 }),
        revision,
      })
      const view = await renderer.view({
        ...{ id: 'main', document: documentOf(cloudLayer(), cloudView()), size: [64, 64] as const },
        ...{ world: world(10, 1), camera: cameraAt(2, 0, 10) },
      })
      for (let i = 0; i <= frames; i++) {
        const time = 3 + (6 * i) / frames
        if (change && i === frames / 2 + 1) await view.update({ world: world(0, 2) })
        view.render({ time, delta: 6 / frames })
      }
      renderer.dispose()
      return drift
    }
    for (const frames of [2, 30]) {
      const [x, z] = await driftAfter(frames)
      assert.ok(Math.abs(x - 90) < 1e-3 && Math.abs(z - 18) < 1e-3, `${x} ${z}`)
    }
    // When the wind dies down they stay where they are.
    const [x] = await driftAfter(30, true)
    assert.ok(x > 55 && x < 65, `${x}`)
  })
})

describe('fog', () => {
  test('asks the terrain where the ground is, and fields how much there is', () => {
    const { passes, modules } = planOf(
      terrainSlots(),
      groundFog(),
      mediumMarch({ divisor: 2 }),
      declareField('fog.amount', fields.fbm({ size: 50, space: 'volume' }), { range: [0, 1] }),
    )
    assert.ok(modules.some((item) => item.fills === 'volume.medium'))
    assert.ok(passes.some((item) => item.pass.id === 'volume.march'))
  })
  test('says what is missing without the slots of the terrain', () => {
    assert.throws(() => planOf(groundFog(), mediumMarch()), /terrain\.height/)
  })
})
