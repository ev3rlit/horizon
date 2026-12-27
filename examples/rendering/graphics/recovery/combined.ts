import { extent, feature, pass, read, render, texture, write } from '@everlight/rendering'
import type { Device, Pixels } from '@everlight/rendering/device'
import * as f from '@everlight/rendering/features'
import {
  boxMesh,
  createRenderer,
  createTemporalView,
  sceneData,
  sceneHost,
  type RenderWorld,
} from '@everlight/rendering/host'
import { color, layer, mask, surface } from '@everlight/rendering/material'
import { groundTape, road, take } from '../ground'
import { camera, route } from '../route'
import type { Clock } from './motion'

export const shifts = ['down', 'up'] as const
export type Shift = (typeof shifts)[number]
export const length = (shift: Shift) => (shift === 'down' ? 48 : 96)
const at = (seq: number) => ({
  ...camera(0),
  position: [0, 1.6, -44 - seq / 4 - (seq >= 18 ? 6 : 0)] as const,
})

// Both upright targets have their front face at the same measured distance.
// Their colours and metallic values also distinguish the two depth writers.
const panel = f.opaqueHit({
  id: 'marker',
  passId: 'marker.hit',
  description: 'Fixed blue survey panel',
  program: {
    uses: ['frame.position', 'gbuffer.codec', 'frame.motion'],
    code: `
    struct Marker {
      @builtin(frag_depth) depth: f32,
      @location(0) albedo: vec4f,
      @location(1) normal: vec4f,
      @location(2) material: vec4f,
      @location(3) motion: vec4f,
    }
    @fragment fn fragment(in: Screen) -> Marker {
      let ray = frame_ray(in.uv);
      let eye = vec3f(view.cell) * 1024.0 + view.origin;
      let p = ray * ((-80.0 - eye.z) / ray.z);
      if (any(abs(p.xy + eye.xy - vec2f(-1.25,1.5)) > vec2f(0.75,1.5))) { discard; }
      let now = view.stableViewProjection * vec4f(p,1.0);
      let old = view.previousViewProjection * vec4f(p,1.0);
      let mv = frame_motion(now.xyw, old.xyw);
      return Marker(view.near / dot(p,view.forward),vec4f(0.09,0.32,0.52,1.0),
        gbuffer_pack_normal(vec3f(0.0,0.0,1.0),0.32,0.625),
        gbuffer_pack_material(MODEL_STANDARD,0.0,0.0,mv.z),vec4f(mv.xy,0.0,0.0));
    }`,
  },
})
const monitor = feature(
  'test.integration',
  { category: 'test', description: 'Record history and the sampling offset in the same submission.' },
  texture('probe.frame', { format: 'rgba32float', size: extent.fixed(2, 1) }),
  pass.image('probe.frame', {
    effect: true,
    reads: [
      read('temporal.color', { as: 'history', previous: 1 }),
      read('temporal.surface', { as: 'surface', previous: 1 }),
    ],
    writes: [write('probe.frame', { as: 'result' })],
    program: `
    fn kernel(id:vec3u) -> Out {
      if (id.x == 0u) {return Out(vec4f(select(0.0,1.0,valid_history), select(0.0,1.0,valid_surface), f32(view.historyValid), view.delta));}
      return Out(vec4f(view.jitter, view.near, 1.0));
    }`,
  }),
)

function graph() {
  const [ground, masks, , shadows] = road()
  const base = surface.layers(
    surface.of({ color: color.hex('#775743'), roughness: 0.8 }),
    layer(surface.of({ color: color.hex('#283749'), roughness: 0.33 }), mask.slot('ground.slope')),
    layer(surface.of({ color: color.hex('#b3ad98'), roughness: 0.58 }), mask.slot('ground.curvature')),
  )
  const soil = f.projectedTerrainMaterial('soil', surface.wet(base, mask.slot('environment.wetness')))
  return render.define(
    'combined',
    sceneData({ textureSize: 4 }),
    f.frame(),
    f.environmentSlots(),
    f.surfaces(),
    f.geometry({ occlusion: false }),
    f.standardMaterial('standard'),
    panel,
    ground,
    masks,
    f.terrainMaterial(soil),
    shadows,
    f.lightingSlots(),
    f.surfaceShading(),
    f.deferredLighting(),
    f.skyLighting({ aerialPrefixes: true }),
    f.ambientOcclusion(),
    f.temporalResolve({ freshBackground: true, limitMovingHighlights: true }),
    f.motionBlur({ shutterAngle: 180, samples: 8 }),
    monitor,
    f.colorGrading(),
    f.toneMapping(),
    f.present(),
  )
}
function sample(p: Pixels, x: number, y: number) {
  const k = (y * p.width + x) * p.channels
  return Array.from(p.data.slice(k, k + p.channels))
}
function shown(p: Pixels) {
  const rgb = new Uint8Array(320 * 180 * 3)
  let k = 0
  for (let i = 0; i < p.data.length; i++) {
    const v = p.data[i],
      code = Math.round(v * 255)
    if (v < 0 || v > 1 || Math.abs(v - code / 255) > 1e-6 || (i % 4 === 3 && code !== 255))
      throw Error('Invalid display')
    if (i % 4 !== 3) rgb[k++] = code
  }
  return rgb.toBase64()
}

export async function combined(device: Device, shift: Shift, clock?: Clock) {
  const tape = groundTape()
  tape.advance(0, 0)
  const document = graph()
  const hash = take(f.checkFrame(document, device.capabilities)).hash
  const world: RenderWorld = {
    id: 'station',
    revision: 1,
    meshes: [boxMesh('box')],
    textures: [],
    instances: [
      { id: 'post', mesh: 'box', surface: 'granite', position: [1.25, 1.5, -80.5], scale: [1.5, 3, 1] },
      ...tape.gravel,
    ],
    surfaces: [
      {
        id: 'granite',
        program: 'standard',
        baseColor: [0.65, 0.235, 0.012, 1],
        roughness: 0.5,
        metallic: 0.125,
      },
    ],
    lights: [
      {
        id: 'sun',
        kind: 'directional',
        color: [1, 0.94, 0.88],
        direction: [0.63, -0.78, -0.28],
        illuminance: 92000,
      },
    ],
    environment: { 'weather.wind': route.wind, 'weather.cloudCoverage': 0.45 },
  }
  const renderer = createRenderer({
    device,
    modules: [
      sceneHost(),
      f.cloudHost(),
      f.shadowHost({ changes: ['terrain.casters.changes'] }),
      f.fieldHost({ rasters: tape.rasters }),
      f.terrainHost({ material: 'soil' }),
    ],
  })
  try {
    let ground = tape.advance(at(0).position[2], 1)
    const view = await renderer.view({
      id: 'ride',
      world,
      document,
      size: [320, 180],
      retain: true,
      camera: at(0),
      jitter: true,
      cycleOrder: 'dependency',
      cycleBudget: 3,
    })
    const policy = {
      initial: shift === 'down' ? 0 : 3,
      targetMs: shift === 'down' ? 0.01 : 500,
      deviceGeneration: 1,
    }
    const control = createTemporalView(view, policy)
    let next = 0
    return {
      async frame(seq: number) {
        if (seq !== next++ || seq >= length(shift)) throw Error('Integration sequence')
        const camera = at(seq),
          z = camera.position[2]
        if (seq) {
          ground = tape.advance(z, seq + 1)
          const weather =
            seq === 24
              ? {
                  world: {
                    ...world,
                    revision: 2,
                    environment: { 'weather.wind': route.gust, 'weather.cloudCoverage': 0.73 },
                  },
                }
              : {}
          await view.update({ camera, ...weather })
        }
        clock?.reset()
        const start = performance.now()
        const ticket = await control.render({
          seq,
          time: seq / 60,
          continuity: seq === 18 ? 'cameraCut' : 'continuous',
        })
        await device.idle()
        const idleMs = performance.now() - start
        const timing = clock ? await clock.finish(idleMs) : null
        if (timing && (timing.submissions.length !== 1 || timing.submissions[0] !== ticket.submission))
          throw Error('Unmatched submission')
        const decision = control.observe(ticket, timing ? timing.gpu : 1)
        const { execution, renderSize: inner, outputSize: output, passes } = view.inspect()
        if (execution.warnings.length) throw Error(execution.warnings.join(','))
        const cycles = execution.cycles.map(({ id, completed, charged }) => [id, completed, charged])
        const reads = execution.reads!.filter((r) => r.resource === 'cloud.shadowShare')
        const ran = passes.filter((p) => p.state === 'ran' || p.state === 'part').map((p) => p.pass)
        const common = {
          seq,
          z,
          ...ground,
          hash,
          policy,
          ticket,
          decision,
          idleMs,
          timing,
          inner,
          output,
          cycles,
          reads,
          ran,
        }
        if (!clock) return { ...common, capture: null }
        const read = async (id: string, size: readonly number[] = output, n = 4) => {
          const p = await view.capture(id)
          if (
            p.channels !== n ||
            p.width !== size[0] ||
            p.height !== size[1] ||
            p.data.length !== size[0] * size[1] * n ||
            !p.data.every(Number.isFinite)
          )
            throw Error('Bad plane ' + id)
          return p
        }
        const flags = Array.from((await read('probe.frame', [2, 1])).data)
        const depth = await read('scene.depth', inner, 1),
          normal = await read('gbuffer.normal', inner),
          albedo = await read('gbuffer.albedo', inner)
        const [w, h] = inner
        const points = [-1.25, 1.25, 0].map((dx) => {
          const x = Math.floor(w * (0.5 + (dx * Math.sqrt(3) * 9) / (32 * (80 + z))))
          const y = Math.floor(h * (dx ? 0.5 : 0.8))
          return {
            x,
            y,
            depth: sample(depth, x, y)[0],
            normal: sample(normal, x, y),
            albedo: sample(albedo, x, y),
          }
        })
        const speed = (await read('motionBlur.velocity')).data
        let peak = 0
        for (let i = 0; i < speed.length; i += 4)
          peak = Math.max(peak, Math.hypot(speed[i], speed[i + 1]))
        const channels: Record<string, number[]> = {}
        for (const id of ['temporal.color', 'temporal.surface', 'scene.resolved'])
          channels[id] = sample(await read(id), 160, 144)
        const rgb = shown(await read('display.color'))
        return { ...common, capture: { flags, points, peak, channels, rgb } }
      },
      close() {
        control.dispose()
        renderer.dispose()
      },
    }
  } catch (e) {
    renderer.dispose()
    throw e
  }
}
