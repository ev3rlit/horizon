import assert from 'node:assert/strict'
import test from 'node:test'
import { library, defineCall } from '../src/engine'
import { z } from 'zod'
import { sampledCalls } from '../src/representation/device'
import { render, feature, pass, read, write, compileSource } from '../src'
import { createRecordingDevice, recordingCapabilities } from '../src/device/recording'
import {
  sampledGeometry,
  densityVolume,
  frame,
  checkFrame,
  bilinearResolve,
  simpleToneMap,
  present,
} from '../src/features'
import { sampleIds, sampledHost, createRenderer, type SampledFrame } from '../src/host'
import { points, voxel, statistics } from '../src/representation/domains'
import { lit } from './gpu/lighting.world'
import { temporal } from './gpu/temporal.world'

const block = points.block({
  origin: [32000, 0, 0],
  stepM: 0.002,
  samples: [
    { id: 'p', center: [0, 0, -3], color: [1, 0, 0], radius: 0.1 },
    { id: 'a', center: [0, 1, -3], color: [0, 1, 0], radius: 0.1 },
  ],
})
const batch = { block, mode: 'points' } as const
const grid = { origin: [31999, -1, -4], size: [2, 2, 2], cellM: 1 } as const
const volume = {
  block: voxel.block({ ...grid, density: new Float32Array(8).fill(0.5) }),
  radiance: [0, 1, 0],
} as const
const camera = { position: [32000, 0, 0], rotation: [0, 0, 0, 1], near: 0.1, fov: Math.PI / 2 } as const
const world = {
  id: 'scan',
  revision: 1,
  meshes: [],
  textures: [],
  surfaces: [],
  instances: [],
  lights: [],
  environment: {},
}
const light = feature(
  'test.show',
  { category: 'lighting', description: 'Unlit sample reflectance.' },
  pass.image('test.copy', {
    reads: [read('gbuffer.albedo', { as: 'albedo' })],
    writes: [write('scene.color', { as: 'color', stage: 'lighting' })],
    program: 'fn kernel(id:vec3u)->Out{return Out(vec4f(textureLoad(albedo,vec2i(id.xy),0).rgb,1.0));}',
  }),
)
const document = render.define(
  'sampleTest',
  frame(),
  sampledGeometry({ identify: true }),
  light,
  densityVolume(),
  bilinearResolve(),
  simpleToneMap(),
  present(),
)

test('R0 versioned render calls expand to the same graph and preserve both origins', () => {
  const source = {
    kind: 'rendering.source',
    version: 1,
    id: 'mixed',
    contract: 'frame',
    program: {
      version: 1,
      compose: [
        { use: 'base@1', options: {} },
        { use: 'sampled.geometry@1', options: { identify: true } },
        { use: 'sampled.volume@1', options: {} },
      ],
    },
  }
  const calls = library({ ...sampledCalls, 'base@1': defineCall(z.strictObject({}), () => lit('base')) })
  const result = compileSource(JSON.stringify(source), calls, recordingCapabilities)
  if (!result.ok) throw Error(JSON.stringify(result.error))
  assert.equal(
    render.hash(result.value.document),
    render.hash(
      render.define('mixed', lit('base'), sampledGeometry({ identify: true }), densityVolume()),
    ),
  )
  assert.deepEqual(
    result.value.origins.slice(-2).map((o) => o.use),
    ['sampled.geometry@1', 'sampled.volume@1'],
  )
  source.program.compose[2].use = 'sampled.volume@2'
  assert.ok(!compileSource(source, calls, recordingCapabilities).ok)
})

for (const compute of [false, true]) {
  test(
    'R13 compose the selected surfels, mesh and extinction in a single native depth chain ' + compute,
    () => {
      const device = createRecordingDevice({ compute })
      try {
        const graph = lit('mixed', sampledGeometry(), densityVolume())
        const decoded = render.parse(render.serialize(graph))
        assert.equal(render.hash(graph), render.hash(decoded))
        const check = checkFrame(decoded, device.capabilities)
        if (!check.ok) throw Error(JSON.stringify(check.error))
        const plan = render.compile(decoded, device.capabilities)
        assert.equal(
          plan.passes.filter((p) => p.depth?.to?.resource === 'scene.depth' && p.depth.load === 'clear')
            .length,
          1,
        )
        assert.equal(plan.passes.filter((p) => p.pass.id === 'sampled.transfer').length, 1)
        const reactive = 'sampled.reactive'
        assert.ok(!plan.passes.some((p) => p.pass.id === reactive))
        const filtered = render.compile(
          temporal({}, sampledGeometry(), densityVolume()),
          device.capabilities,
        )
        assert.ok(filtered.passes.some((p) => p.pass.id === reactive))
      } finally {
        device.dispose()
      }
    },
  )

  test(
    'R5 independently consumes an extinction grid without a point, mesh or depth provider ' + compute,
    async () => {
      const device = createRecordingDevice({ compute })
      const selection: SampledFrame = { points: [{ ...batch, mode: 'surfels' }], volume }
      const renderer = createRenderer({ device, modules: [sampledHost(selection)] })
      const backdrop = feature(
        'test.backdrop',
        { category: 'lighting', description: 'Constant light behind the cells.' },
        pass.image('test.fill', {
          writes: [write('scene.color', { as: 'color', stage: 'lighting' })],
          program: 'fn kernel(id:vec3u)->Out{return Out(vec4f(1.0));}',
        }),
      )
      const graph = render.define(
        'cells',
        frame(),
        backdrop,
        densityVolume(),
        bilinearResolve(),
        simpleToneMap(),
        present(),
      )
      try {
        const view = await renderer.view({ id: 'cells', document: graph, world, camera, size: [65, 65] })
        view.render({ time: 0, delta: 1 / 60 })
        assert.equal(view.inspect().metrics['render.sampled.densityBytes'], 32)
        assert.equal(view.inspect().metrics['render.sampled.pointBytes'], undefined)
      } finally {
        renderer.dispose()
        device.dispose()
      }
    },
  )

  test(
    'R7 selected immutable batches upload once, replacement changes only the affected channel ' +
      compute,
    async () => {
      const device = createRecordingDevice({ compute })
      let selected: SampledFrame = { points: [batch], volume }
      const renderer = createRenderer({ device, modules: [sampledHost(() => selected)] })
      try {
        const view = await renderer.view({
          id: 'scan',
          document,
          world,
          camera,
          size: [65, 65],
          retain: true,
        })
        const tick = () => {
          view.render({ time: 0, delta: 1 / 60 })
          const m = view.inspect().metrics
          return [m['render.sampled.pointBytes'] ?? 0, m['render.sampled.densityBytes'] ?? 0]
        }
        assert.deepEqual(tick(), [192, 32])
        assert.deepEqual(tick(), [0, 0])
        selected = {
          ...selected,
          volume: { ...volume, block: voxel.block({ ...grid, density: new Float32Array(8) }) },
        }
        assert.deepEqual(tick(), [0, 32])
        const supplement = statistics.estimate(
          { id: 'grain', measure: 'area', direction: [0, 0, 1], band: 'small', basis: 'local' },
          [{ weight: 1, coverage: 0.5, slope: [0.25, 0] }],
        )
        const grain = { ...batch, statistics: supplement }
        selected = { points: [{ ...grain, filter: ['slope'] }] }
        assert.deepEqual(tick(), [192, 0])
        selected = { points: [{ ...grain, filter: ['slope'] }] }
        assert.deepEqual(tick(), [0, 0])
        selected = { points: [{ ...grain, filter: ['coverage'] }] }
        assert.deepEqual(tick(), [192, 0])
        selected = { points: [{ ...grain, filter: ['slope', 'coverage'] }] }
        assert.deepEqual(tick(), [192, 0])
        selected = { points: [{ ...grain, filter: ['coverage', 'slope'] }] }
        assert.deepEqual(tick(), [0, 0])
        selected = { points: [{ ...grain, filter: ['coverage', 'coverage'] }] }
        assert.throws(tick, /Choose each statistical channel once/)
        selected = { points: [{ ...grain, filter: ['color'] }] }
        assert.throws(tick, /not measured/)
        selected = {}
        assert.deepEqual(tick(), [0, 0])
        assert.deepEqual(sampleIds({ points: [batch] }), [null, 'p', 'a'])
        assert.throws(() => sampleIds({ points: [batch, batch] }))
      } finally {
        renderer.dispose()
        device.dispose()
      }
    },
  )
}

test('R7/R13 failure before upload on untrusted surfels, unknown cells, or one record past the binding limit', async () => {
  for (const selection of [
    { points: [{ ...batch, mode: 'surfels' }] },
    {
      volume: {
        ...volume,
        block: voxel.block({ ...grid, density: new Float32Array(8), states: [0, 1, 2, 0, 0, 0, 0, 0] }),
      },
    },
    { volume: { ...volume, block: voxel.block({ ...grid, states: new Uint8Array(8) }) } },
    { points: [batch] },
  ] satisfies SampledFrame[]) {
    const capabilities = {
      ...recordingCapabilities,
      limits: {
        ...recordingCapabilities.limits,
        storageBytes: 'volume' in selection || selection.points[0].mode === 'surfels' ? 2048 : 96,
      },
    }
    const device = createRecordingDevice({ capabilities })
    const renderer = createRenderer({ device, modules: [sampledHost(selection)] })
    try {
      await assert.rejects(
        async () => {
          const view = await renderer.view({ id: 'scan', document, world, camera, size: [65, 65] })
          view.render({ time: 0, delta: 1 / 60 })
        },
        (e: unknown) => /sampleBasis|sampleCapacity|sampleDensity/.test(JSON.stringify(e)),
      )
      assert.equal(device.commands.filter((c) => c.kind === 'writeBuffer').length, 0)
    } finally {
      renderer.dispose()
      device.dispose()
    }
  }
})
