import { createWebGL2Device } from '../../src/device/webgl2'
import { createWebGPUDevice } from '../../src/device/webgpu'
import { createRenderer, boxMesh, sceneHost, type RenderView, type Vec3 } from '../../src/host'
import { render, feature, pass, read, write } from '../../src'
import { frame, bilinearResolve, present, simpleToneMap, geometry } from '../../src/features'
import {
  sampledHost,
  sampledGeometry,
  densityVolume,
  sampleIds,
  type SampledFrame,
} from '../../src/representation/device'
import * as points from '../../src/representation/points'
import * as voxel from '../../src/representation/voxel'
import * as statistics from '../../src/representation/statistics'
import { observation } from '../../src/engine'
import { compile, standard, archive, stream, selected } from '../../src/representation'
import { createDisplayGroup } from '../../src/integration/group'

import { lit } from './lighting.world'

const origin: Vec3 = [32000, 0, 0]
const camera = { position: origin, rotation: [0, 0, 0, 1], fov: Math.PI / 2, near: 0.1 } as const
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
  'test.inspect',
  { category: 'lighting', description: 'Read unlit linear surface reflectance.' },
  pass.image('test.copy', {
    reads: [read('gbuffer.albedo', { as: 'albedo' })],
    writes: [write('scene.color', { as: 'color', stage: 'lighting' })],
    program: 'fn kernel(id:vec3u)->Out{return Out(vec4f(textureLoad(albedo,vec2i(id.xy),0).rgb,1.0));}',
  }),
)
const front = points.block({
  origin,
  stepM: 0.002,
  samples: [
    {
      id: 'leaf',
      center: [0, 0, -2],
      radius: 0.5,
      color: [1, 0, 0],
      normal: [0, 0, 1],
      tangent: [1, 0, 0],
      radii: [0.5, 0.25],
    },
  ],
})
const back = points.block({
  origin,
  stepM: 0.002,
  samples: [
    { id: 'bark', center: [0, 0, -4], radius: 0.5, color: [0, 0, 1] },
    { id: 'side', center: [1.5, 0, -3], radius: 0.3, color: [0, 1, 0] },
  ],
})
const tile = (coverage: number) =>
  statistics.estimate(
    { id: 'branch', measure: 'projected', basis: 'local', band: 'fine', direction: [0, 0, -1] },
    [
      { weight: 1, coverage, color: [1, 1, 0], slope: [-0.5, 0] },
      { weight: 1, coverage, color: [1, 1, 0], slope: [0.5, 0] },
    ],
  )
const grid = (sigma: number) =>
  voxel.block({
    origin: [31999, -1, -3],
    size: [2, 2, 2],
    cellM: 1,
    density: new Float32Array(8).fill(sigma),
  })
const volume = { block: grid(Math.LN2), radiance: [0, 1, 0] as Vec3 }
const sheets: NonNullable<SampledFrame['points']> = [
  { block: back, mode: 'points' },
  { block: front, mode: 'surfels' },
]
async function sample(view: RenderView, x: number, y: number, texture: string) {
  const { width, channels, data } = await view.capture(texture)
  const i = (y * width + x) * channels
  return Array.from(data.slice(i, i + channels))
}

async function run(backend: 'webgpu' | 'webgl2') {
  const canvas = document.createElement('canvas')
  const device = await (backend === 'webgpu' ? createWebGPUDevice : createWebGL2Device)({
    canvas,
    debug: true,
  })
  let selection: SampledFrame = { points: sheets, volume }
  const renderer = createRenderer({
    device,
    modules: [sceneHost(), sampledHost((c) => (c.display ? (selected(c) as SampledFrame) : selection))],
  })
  try {
    const graph = render.define(
      'sampleTest',
      frame(),
      sampledGeometry({ identify: true, roughness: 0 }),
      light,
      densityVolume(),
      bilinearResolve(),
      simpleToneMap(),
      present(),
    )
    const view = await renderer.view({
      id: 'scan',
      document: graph,
      world,
      camera,
      size: [65, 65],
      retain: true,
    })
    const tick = () => view.render({ time: 0, delta: 1 / 60 })
    const center = (id: string) => sample(view, 32, 32, id)
    const shot = async () => ({
      color: await center('scene.color'),
      base: await center('gbuffer.albedo'),
      transmission: (await center('sampled.transmission'))[0],
      depth: (await center('scene.depth'))[0],
      token: (await center('sampled.owner')).map((x) => Math.round(255 * x)),
      roughness: (await center('gbuffer.normal'))[2],
      metrics: view.inspect().metrics,
    })
    tick()
    const ids = sampleIds(selection)
    const first = await shot()
    const hole = await sample(view, 32, 40, 'scene.depth')
    const side = await sample(view, 48, 32, 'gbuffer.albedo')
    tick()
    const repeated = await shot()
    const augmentation = tile(0.001)
    selection = {
      points: [sheets[0], { ...sheets[1], statistics: augmentation, filter: ['slope'] }],
      volume,
    }
    tick()
    const filtered = await shot()
    selection = {
      points: [sheets[0], { ...sheets[1], statistics: augmentation, filter: ['color'] }],
      volume,
    }
    tick()
    const tinted = await shot()
    selection = { points: [sheets[0], { ...sheets[1], statistics: tile(0) }], volume }
    tick()
    const revealed = await shot()
    const a = Math.SQRT1_2
    const tilt = points.block({
      ...front,
      samples: [{ ...front.samples[0], normal: [a, 0, a], tangent: [a, 0, -a] }],
    })
    selection = { points: [{ mode: 'surfels', block: tilt }] }
    tick()
    const slopedDepth = (await sample(view, 35, 32, 'scene.depth'))[0]
    const backFacing = points.block({ ...front, samples: [{ ...front.samples[0], normal: [0, 0, -1] }] })
    selection = { points: [sheets[0], { mode: 'surfels', block: backFacing }] }
    tick()
    const backFacingBase = await center('gbuffer.albedo')
    selection = { points: [], volume: { ...volume, block: grid(0) } }
    tick()
    const cleared = await shot()
    selection = { points: [], volume }
    await view.update({ camera: { ...camera, position: [32000, 0, -2] } })
    tick()
    const inside = await shot()
    await view.update({
      camera: {
        position: origin,
        rotation: camera.rotation,
        projection: 'orthographic',
        near: 0.1,
        far: 10,
        height: 4,
      },
    })
    tick()
    const parallel = await shot()
    const outside = (await sample(view, 56, 32, 'sampled.transmission'))[0]
    // Drive the same compiled view through a pinned, lazily materialized selection.
    await view.update({ camera })
    const pages = new Map([
      ['scan', await archive.pack({ kind: 'points', value: front })],
      ['fog', await archive.pack({ kind: 'voxel', value: volume.block })],
      ['moments', await archive.pack({ kind: 'statistics', value: tile(1) })],
    ])
    const grant = observation.authorize({
      id: 'test',
      scope: 'field',
      generation: 1,
      fields: [...pages.keys()],
      span: [0, 3],
    })
    const pin = observation.pin(
      {
        source: 'live',
        scope: 'field',
        generation: 1,
        revision: 1,
        at: 1,
        committedThrough: 1,
        values: Object.fromEntries([...pages].map(([id, p]) => [id, p.entry])),
      },
      grant,
    )
    if (!pin.ok) throw Error('Pin failed')
    const program = compile(
      {
        version: 1,
        subject: 'branch',
        offers: [
          { id: 'leaf', from: 'scan', use: 'points.display@1', options: { mode: 'surfels' } },
          { id: 'tile', from: 'moments', use: 'source.direct@1', options: {} },
          { id: 'tint', from: ['leaf', 'tile'], use: 'surface.filter@1', options: { write: ['color'] } },
          { id: 'grid', from: 'fog', use: 'voxel.display@1', options: { radiance: volume.radiance } },
          { id: 'composite', from: ['tint', 'grid'], use: 'display.volume@1', options: {} },
        ],
        demands: [{ id: 'image', requires: ['display', 'transfer', 'color'] }],
      },
      {
        scan: { provides: ['points', 'frame'] },
        fog: { provides: ['density'] },
        moments: { provides: ['tile', 'color'] },
      },
      standard,
    )
    const store = stream(
      program,
      pin.value,
      Object.fromEntries([...pages.keys()].map((k) => [k, { deviceBytes: 4096, decodedBytes: 8192 }])),
      async (field) => pages.get(field)!.data,
    )
    const group = createDisplayGroup()
    const renderCut = (seq: number) =>
      store.prepare(
        [{ id: 'scan', demand: 'image', routes: [{ offer: 'composite' }] }],
        { deviceBytes: 16384 },
        { seq, deviceGeneration: view.deviceGeneration },
      )
    const cold = renderCut(1)
    if (cold.selection || cold.decision.needs.length !== 3) throw Error('Unexpected cold selection')
    await store.load(cold.decision)
    const ready = renderCut(2)
    if (!ready.selection) throw Error('Selection was never published')
    group.render({ views: [view], seq: 2, time: 0, delta: 1 / 60, selection: ready.selection })
    const streamed = {
      ...(await shot()),
      offer: store.previous('scan')?.offer,
      reads: store.stats().started,
    }
    group.dispose()
    store.close()
    pin.value.release()
    view.dispose()

    // The face at 2.5 m owns the next hit when the 2 m surfel is removed.
    // The 4 m raw point may neither overwrite the face nor claim its ID.
    selection = { points: sheets, volume }
    const mixed = await renderer.view({
      id: 'mesh',
      jitter: false,
      document: lit(
        'mesh',
        geometry({ occlusion: false }),
        sampledGeometry({ identify: true }),
        densityVolume(),
      ),
      world: {
        ...world,
        id: 'wall',
        meshes: [boxMesh('box')],
        surfaces: [{ id: 'cyan', program: 'standard', baseColor: [0, 1, 1, 1] }],
        instances: [{ id: 'wall', mesh: 'box', surface: 'cyan', position: [32000, 0, -3] }],
      },
      camera,
      size: [65, 65],
      retain: true,
    })
    const composite = async () => {
      mixed.render({ time: 0, delta: 1 / 60 })
      return {
        depth: (await sample(mixed, 32, 32, 'scene.depth'))[0],
        token: (await sample(mixed, 32, 32, 'sampled.owner'))[0],
        transmission: (await sample(mixed, 32, 32, 'sampled.transmission'))[0],
        base: await sample(mixed, 32, 32, 'gbuffer.albedo'),
      }
    }
    const overFace = await composite()
    selection = { points: [sheets[0]], volume }
    const behindFace = await composite()
    return {
      streamed,
      overFace,
      behindFace,
      slopedDepth,
      backFacingBase,
      backend: device.capabilities.backend,
      ids,
      first,
      hole,
      side,
      repeated,
      filtered,
      tinted,
      revealed,
      cleared,
      inside,
      parallel,
      outside,
    }
  } finally {
    renderer.dispose()
    device.dispose()
  }
}
export type SampleRun = typeof run
Object.assign(globalThis, { sampleRun: run })
