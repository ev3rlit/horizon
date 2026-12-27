import { render, feature, texture, extent, pass, read, write } from '@everlight/rendering'
import * as f from '@everlight/rendering/features'
import {
  boxMesh,
  createRenderer,
  createTemporalView,
  sceneData,
  sceneHost,
  type RenderWorld,
  type TemporalTicket,
} from '@everlight/rendering/host'
import type { Device, Pixels } from '@everlight/rendering/device'
import type { meter } from '../meter'

export const dynamic = ['pressure', 'headroom'] as const
export const modes = [
  'reference',
  'taa',
  'taaFresh',
  'up',
  'upFresh',
  'shutter',
  'pressure',
  'headroom',
] as const
export type TestMode = (typeof modes)[number]
export const lengthOf = (mode: TestMode) => (mode === 'pressure' ? 52 : mode === 'headroom' ? 110 : 300)
export const testSize = (mode: TestMode) =>
  mode === 'headroom' || mode === 'pressure' ? ([319, 177] as const) : ([320, 180] as const)

/** A plane of three emissive patches at 8 m and one dark occluder at 4 m.
 * This case exercises actual mesh motion with a stationary camera. */
const mesh = boxMesh('unit', 1)
const at = (i: number) => [0.18, 1, 4, 0.018][i]
function scene(seq: number, mode: TestMode): RenderWorld {
  const [w, h] = testSize(mode)
  const run =
    mode === 'pressure' || mode === 'headroom' ? seq % 48 : Math.max(0, Math.min(seq - 119, 120))
  const cx = mode === 'pressure' || mode === 'headroom' ? 47.2 + 4.5 * run : 40.2 + 2.02 * run
  const z = 4
  const unit = (2 * z) / h
  return {
    id: 'plates',
    revision: seq + 1,
    meshes: [mesh],
    textures: [],
    lights: [],
    environment: {},
    surfaces: [0, 1, 2, 3].map((i) => ({
      id: 'patch' + i,
      program: 'grey',
      roughness: [0.25, 0.5, 0.75, 0.125][i],
      metallic: 0,
      baseColor: [0.18, 0.18, 0.18, 1],
      emissive: [at(i), at(i), at(i)],
    })),
    instances: [
      ...[0, 1, 2].map((i) => ({
        id: 'wall' + i,
        mesh: 'unit',
        surface: 'patch' + i,
        position: [((i - 1) * 16 * w) / h / 3, 0, -8.03125] as const,
        scale: [(16 * w) / h / 3, 16.1, 0.0625] as const,
      })),
      {
        id: 'occluder',
        mesh: 'unit',
        surface: 'patch3',
        position: [(cx - w * 0.5) * unit, 0, -z - 0.001],
        scale: [23.6 * unit, 84.6 * unit, 0.002],
      },
    ],
  }
}
const validity = feature(
  'test.history',
  { category: 'test', description: 'Read the same previous copies as the temporal resolve.' },
  texture('test.validity', { format: 'rgba32float', size: extent.fixed(1, 1) }),
  pass.image('test.validity', {
    effect: true,
    reads: [
      read('temporal.color', { as: 'history', previous: 1 }),
      read('temporal.surface', { as: 'surface', previous: 1 }),
    ],
    writes: [write('test.validity', { as: 'outcome' })],
    program: `
    fn kernel(id: vec3u) -> Out {
      return Out(vec4f(select(0.0,1.0,valid_history),select(0.0,1.0,valid_surface),f32(view.historyValid),view.delta));
    }`,
  }),
)
export function plates(mode: TestMode) {
  const blur = mode === 'shutter' || mode === 'pressure' || mode === 'headroom'
  return render.define(
    'plates',
    sceneData({ textureSize: 4 }),
    f.frame(),
    f.environmentSlots(),
    f.surfaces(),
    f.geometry({ occlusion: false, counters: false }),
    f.standardMaterial('grey', { emissive: true }),
    f.lightingSlots(),
    f.surfaceShading(),
    f.deferredLighting(),
    mode === 'reference'
      ? f.bilinearResolve()
      : f.temporalResolve({ freshBackground: mode.endsWith('Fresh') || blur }),
    ...(blur ? [f.motionBlur({ shutterAngle: 180, samples: 8 })] : []),
    ...(mode === 'pressure' || mode === 'headroom' ? [validity] : []),
    f.simpleToneMap({ white: 5 }),
    f.present(),
  )
}
const camera = {
  position: [0, 0, 0],
  rotation: [0, 0, 0, 1],
  near: 0.04,
  fov: Math.PI / 2,
  aperture: 1,
  shutter: 1 / 120,
  iso: 14400,
} as const

export function packed(p: Pixels) {
  const { width, height, channels, data } = p
  if (data.length !== width * height * channels || !data.every(Number.isFinite))
    throw Error('Invalid pixel plane')
  const values = Float32Array.from(data)
  return { width, height, channels, floats: new Uint8Array(values.buffer).toBase64() }
}
async function fingerprint(p: Pixels) {
  const values = Float32Array.from(p.data)
  if (!values.every(Number.isFinite)) throw Error('Invalid history')
  return new Uint8Array(await crypto.subtle.digest('SHA-256', values)).toBase64()
}
async function retained(
  view: Awaited<ReturnType<ReturnType<typeof createRenderer>['view']>>,
  mode: TestMode,
  seq: number,
) {
  const image = await view.capture('display.color')
  const output = await view.capture('scene.resolved')
  const rgba = Uint8Array.from(image.data, (v) => {
    if (!(v >= 0 && v <= 1)) throw Error('Invalid display')
    return Math.round(v * 255)
  })
  const y = [54, 63, 72, 81, 90, 99, 108, 117],
    linear: number[] = []
  for (const row of y)
    for (let x = 0; x < output.width; x++) {
      const offset = (row * output.width + x) * 4
      const v =
        0.2126 * output.data[offset] +
        0.7152 * output.data[offset + 1] +
        0.0722 * output.data[offset + 2]
      if (!Number.isFinite(v)) throw Error('Invalid linear luma')
      linear.push(v)
    }
  const history =
    mode !== 'reference'
      ? [
          await fingerprint(await view.capture('temporal.color')),
          await fingerprint(await view.capture('temporal.surface')),
        ]
      : null
  const patches: Record<string, ReturnType<typeof packed>> = {}
  if (mode === 'reference' && seq === 60)
    for (const slot of [
      'scene.depth',
      'gbuffer.normal',
      'gbuffer.albedo',
      'gbuffer.motion',
      'gbuffer.material',
      'scene.color',
      'scene.resolved',
      'display.color',
    ])
      patches[slot] = packed(await view.capture(slot))
  return { rgb: rgba.toBase64(), linear, history, patches }
}
export type Clock = ReturnType<typeof meter>
export async function motion(device: Device, mode: TestMode, clock?: Clock) {
  const renderer = createRenderer({ device, modules: [sceneHost()] })
  const adaptive = mode === 'pressure' || mode === 'headroom'
  const scale = mode.startsWith('up') ? ([2, 3] as const) : ([1, 1] as const)
  const size = testSize(mode)
  const policy = {
    initial: mode === 'pressure' ? 0 : 3,
    targetMs: mode === 'pressure' ? 0.01 : 100,
    deviceGeneration: 1,
  }
  try {
    const view = await renderer.view({
      id: 'plate',
      document: plates(mode),
      world: scene(0, mode),
      camera,
      size,
      retain: true,
      jitter: mode !== 'reference',
      scale,
    })
    const control = adaptive ? createTemporalView(view, policy) : undefined
    let held: { ticket: TemporalTicket; gpu: number | null } | undefined
    let next = 0
    return {
      async frame(seq: number) {
        if (seq !== next++ || seq >= lengthOf(mode)) throw Error('Motion sequence')
        if (seq) await view.update({ world: scene(seq, mode) })
        const time = seq / 60
        clock?.reset(!adaptive)
        const start = performance.now()
        const cut = seq === 18
        const request = { seq, time, continuity: cut ? ('cameraCut' as const) : ('continuous' as const) }
        const ticket = control ? await control.render(request) : undefined
        if (!control) view.render({ time, delta: seq ? 1 / 60 : 0 })
        await device.idle()
        const idleMs = performance.now() - start
        const report = view.inspect()
        const passes = report.passes.filter((v) => v.state === 'ran').map((v) => v.pass)
        for (const id of [
          'geometry.draw',
          mode === 'reference' ? 'resolve.bilinear' : 'temporal.accumulate',
          'toneMapping.simple',
          'present.show',
        ]) {
          if (passes.filter((v) => v === id).length !== 1)
            throw Error('Missing or repeated ' + id + ': ' + passes)
        }
        const base = {
          seq,
          inner: report.renderSize,
          output: report.outputSize,
          blur: passes.includes('motionBlur.apply'),
          bytes: report.metrics['render.resource.allocated.bytes'],
        }
        if (!control || !ticket) {
          const capture = clock && seq >= 60 ? await retained(view, mode, seq) : null
          return { ...base, capture }
        }
        const timing = clock ? await clock.finish(idleMs) : null
        if (timing && (timing.submissions.length !== 1 || timing.submissions[0] !== ticket.submission))
          throw Error('Wrong temporal submission')
        const gpu = timing ? timing.gpu : 1
        if (seq === 5) held = { ticket, gpu }
        const decision = seq === 5 ? null : control.observe(ticket, gpu)
        const delayed = seq === 40 ? control.observe(held!.ticket, held!.gpu) : null
        const duplicate = seq === 8 ? control.observe(ticket, gpu) : null
        if (seq === 8 && (await control.render(request)) !== ticket)
          throw Error('Retry made another submission')
        const reads = clock ? Array.from((await view.capture('test.validity')).data) : null
        const points: Record<string, number[]> = {}
        if (clock) {
          for (const slot of ['temporal.color', 'motionBlur.velocity', 'scene.resolved']) {
            const p = await view.capture(slot)
            if (p.channels !== 4 || p.width !== size[0] || p.height !== size[1])
              throw Error('Bad output extent')
            const center = Math.trunc(47.2 + 4.5 * (seq % 48))
            const k = 4 * (Math.floor(size[1] / 2) * size[0] + center)
            points[slot] = Array.from(p.data.slice(k, k + 4))
            if (slot === 'motionBlur.velocity') {
              let peak = 0
              for (let i = 0; i < p.data.length; i += 4)
                peak = Math.max(peak, Math.hypot(p.data[i], p.data[i + 1]))
              points.peak = [peak]
            }
          }
        }
        return { ...base, policy, ticket, timing, idleMs, decision, delayed, duplicate, reads, points }
      },
      close() {
        control?.dispose()
        renderer.dispose()
      },
    }
  } catch (e) {
    renderer.dispose()
    throw e
  }
}
