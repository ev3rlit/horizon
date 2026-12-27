import {
  extent,
  feature,
  lifetime,
  pass,
  read,
  render,
  texture,
  wgsl,
  write,
} from '@everlight/rendering'
import {
  createRenderer,
  deformationUsage,
  sceneData,
  sceneHost,
  lookAt,
  type RenderView,
} from '@everlight/rendering/host'
import { characterGeometry, deformWorld } from '@everlight/rendering/integration'
import { defineMaterial, surface, point, field } from '@everlight/rendering/material'
import type { Device, Pixels } from '@everlight/rendering/device'
import * as f from '@everlight/rendering/features'
import { fault } from '../../../../packages/rendering/src/ir/fault'

export type Path = 'cpu' | 'vertex'
const triangle = [
  [-0.75, -0.5, 0],
  [0.75, -0.5, 0],
  [0, 0.65, 0],
]
const normals = triangle.map(() => [0, 0, 1]),
  tangents = triangle.map(() => [1, 0, 0, 1])
const dx = (tick: number) => Math.min(2, tick - 10) * 0.25
const morph = (tick: number) => (tick >= 15 ? 0.1 : 0)
const eye = (tick: number) => (tick >= 16 ? 0.1 : 0)
const camera = (tick: number) => ({
  position: [eye(tick), 0, 5] as const,
  rotation: lookAt([0, 0, 5], [0, 0, 0]),
  fov: 2 * Math.atan(0.225),
  near: 0.04,
})
const location = (tick: number) => dx(tick) + morph(tick)
function sample(tick: number, path: Path, cut: boolean) {
  const binding = tick >= 13 ? 2 : 1
  // Last cut has two translated joints with the same 90 degree rotation.
  const turn = tick === 19
  return deformWorld(
    {
      id: 'motion',
      revision: tick,
      meshes: [],
      textures: [],
      environment: {},
      lights: [
        {
          kind: 'directional',
          id: 'sun',
          direction: [0, -0.6, -0.8],
          color: [1, 1, 1],
          illuminance: 10000,
        },
      ],
      surfaces: [{ id: 'skin', program: 'skin', ...(cut && { alphaCutoff: 0.5 }) }],
      instances: [{ id: 'actor', mesh: 'body', surface: 'skin', position: [0, 0, 0] }],
    },
    {
      scope: 'motion',
      generation: 0,
      tick,
      at: tick,
      path,
      instances: [
        {
          instance: 'actor',
          generation: 0,
          bindingRevision: binding,
          mappingRevision: binding,
          sample: {
            key: 'actor',
            revision: 1,
            topology: 1,
            positions: triangle.map(([x, y, z]) =>
              turn ? [-y + 0.5, x, z] : [x + location(tick), y, z],
            ),
            corners: [0, 1, 2],
            uv: [
              [0.25, 0],
              [0.75, 0],
              [0.5, 1],
            ],
            normals: turn ? triangle.map(() => [-0.6, 0, 0.8]) : normals,
            tangents: turn ? triangle.map(() => [0, 1, 0, 1]) : tangents,
          },
          vertex: {
            positions: triangle,
            normals: turn ? triangle.map(() => [0, 0.6, 0.8]) : normals,
            tangents,
            table: {
              offsets: [0, 2, 4, 6],
              values: [0.75, 0.25, 0.75, 0.25, 0.75, 0.25],
              joints: [0, 1, 0, 1, 0, 1],
            },
            palette: [0, 4 * dx(tick)].map((x) =>
              turn
                ? [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, x, 0, 0, 1]
                : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1],
            ),
            morphs: [{ weight: turn ? 0 : morph(tick), positions: triangle.map(() => [1, 0, 0]) }],
          },
        },
      ],
    },
  )
}

// Read the same slot as the three draw stages. The last row carries the light
// matrix, so the CPU raster oracle needs no knowledge of cascade fitting.
function document(path: Path, cut: boolean) {
  return render.define(
    'motion',
    sceneData({ textureSize: 4 }),
    f.frame(),
    f.environmentSlots(),
    f.surfaces(),
    defineMaterial(
      'skin',
      surface.of({
        color: [0.8, 0.5, 0.2],
        reactive: 0.25,
        ...(cut && { alpha: field.coordinate('x', point.uv()) }),
      }),
    ),
    characterGeometry({ prepass: true, occlusion: false }, path),
    f.lightingSlots(),
    f.surfaceShading(),
    f.deferredLighting(),
    f.cascadedShadows({ count: 1, resolution: 512, distance: 8, nearest: 8, cache: false }),
    f.shadowMask(),
    feature(
      'motion.inspect',
      { category: 'debug', description: 'Pre-projection deformation channels and cascade projection.' },
      texture('motion.points', {
        format: 'rgba32float',
        size: extent.fixed(4, 5),
        lifetime: lifetime.frame(),
      }),
      pass.image('motion.read', {
        effect: true,
        reads: [read('scene.vertices', { as: 'probe_vertices' })],
        writes: [write('motion.points', { as: 'points' })],
        program: {
          uses: ['scene.deform', 'scene.directions', 'shadow.cascadeLookup'],
          code: wgsl`
 fn kernel(id:vec3u)->Out{
   if(id.y == 4u){ return Out(u.shadow_matrices[0][id.x]); }
   let i = min(2u,id.x);
   let v = probe_vertices[i];
   var p = vec4f(v.position,0.0);
   if(id.y == 2u){ p = vec4f(scene_direction(v.normal),0.0); }
   if(id.y == 3u){ p = scene_tangent(v.tangent); }
   return Out(scene_deform(i,p,id.y));
 }`,
        },
      }),
    ),
    f.bilinearResolve(),
    f.simpleToneMap(),
    f.present(),
  )
}
function ensure(test: unknown, why: string): asserts test {
  if (!test) throw Error(why)
}
type Pt = number[]
// Test every pixel centre against the three signed edge distances in pixels.
// The only tolerance is a one-pixel band along the actual contour.
export function raster(p: Pixels, vertices: Pt[], name: string) {
  const { width: w, height: h, channels: c, data } = p
  const sides = vertices.map(([x, y], i) => {
    const [u, v] = vertices[(i + 1) % 3]
    const l = Math.hypot(u - x, v - y)
    return [(y - v) / l, (u - x) / l, (x * v - y * u) / l]
  })
  let covered = 0,
    interior = 0,
    miss = 0,
    stale = 0
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      let lo = Infinity,
        hi = -Infinity
      for (const [a, b, k] of sides) {
        const d = a * (i + 0.5) + b * (j + 0.5) + k
        lo = Math.min(lo, d)
        hi = Math.max(hi, d)
      }
      const z = data[(j * w + i) * c]
      ensure(Number.isFinite(z), name + ' nonfinite')
      if (z > 0) covered++
      if (lo > 1 || hi < -1) {
        interior++
        if (z <= 0) miss++
      }
      if (lo < -1 && hi > 1 && z > 0) stale++
    }
  ensure(
    interior > 0 && covered > 0 && !miss && !stale,
    name + ' ' + JSON.stringify({ vertices, covered, interior, miss, stale }),
  )
  return { covered, interior, miss, stale }
}
async function inspect(view: RenderView, tick: number, cut: boolean) {
  const invalid = tick === 10 || tick === 13 || tick >= 18
  const last = invalid ? tick : tick === 12 && view.id !== 'A' ? 10 : tick - 1
  const u = invalid ? 0 : (location(tick) - location(last) - eye(tick) + eye(last)) / 4
  const points = (await view.capture('motion.points')).data
  const matrix = points.slice(64, 80)
  let error = 0
  for (const [i, [x, y, z]] of triangle.entries()) {
    const rows =
      tick === 19
        ? [
            [0.5 - y, x, z],
            [0.4 - y, x, -5],
            [-0.6, 0, 0.8],
            [0, 1, 0, 1],
          ]
        : [
            [x + location(tick), y, z],
            [x + location(last) - eye(tick), y, z - 5],
            normals[i],
            tangents[i],
          ]
    for (const [r, row] of rows.entries())
      for (const [j, value] of row.entries()) {
        error = Math.max(error, Math.abs(value - points[r * 16 + i * 4 + j]))
      }
    ensure(Math.sign(points[i * 4 + 3]) === (invalid ? -1 : 1), 'history sign ' + tick)
  }
  ensure(error < 0.0001, 'pre-projection ' + tick + ' ' + error + ' ' + points)
  const mesh = triangle.map(([x, y]) =>
    tick === 19 ? [0.4 - y, x] : [x + location(tick) - eye(tick), y],
  )
  if (cut) mesh[0] = mesh[0].map((x, i) => (x + mesh[1][i]) / 2)
  const depth = await view.capture('scene.depth')
  const body = raster(
    depth,
    mesh.map(([x, y]) => [80 + x * 40, 45 - y * 40]),
    'depth ' + tick,
  )
  const shadow = raster(
    await view.capture('shadow.cascades', { layer: 0 }),
    mesh.map(([x, y]) => {
      const clip = (r: number) => matrix[r] * x + matrix[r + 4] * y - 5 * matrix[r + 8] + matrix[r + 12]
      return [(1 + clip(0)) * 256, (1 - clip(1)) * 256]
    }),
    'shadow ' + tick,
  )
  const motion = await view.capture('gbuffer.motion'),
    material = await view.capture('gbuffer.material'),
    color = await view.capture('gbuffer.albedo')
  let uvError = 0,
    reactiveError = 0,
    actual = 0
  for (let i = 0; i < 160 * 90; i++) {
    if (depth.data[i * depth.channels] <= 0) continue
    actual = motion.data[i * motion.channels]
    uvError = Math.max(uvError, Math.abs(actual - u), Math.abs(motion.data[i * motion.channels + 1]))
    reactiveError = Math.max(
      reactiveError,
      Math.abs(material.data[i * material.channels + 3] - (invalid ? 1 : 0.25)),
    )
    ensure(color.data[i * color.channels] > 0, 'missing color ' + tick)
  }
  ensure(
    uvError <= 2 ** -10 && reactiveError <= 1 / 255,
    'G-buffer ' + JSON.stringify({ tick, u, actual, uvError, reactiveError }),
  )
  return { id: view.id, tick, expected: u, actual, error, uvError, reactiveError, body, shadow }
}
export async function motionScene(device: Device, path: Path, cut: boolean) {
  const renderer = createRenderer({
    device,
    deformationRetention: {},
    modules: [sceneHost(), f.shadowHost()],
  })
  const views: RenderView[] = []
  const plan = document(path, cut),
    start = sample(10, path, cut)
  return {
    async open() {
      for (const id of ['A', 'B', 'C'])
        views.push(
          await renderer.view({
            id,
            world: start,
            document: plan,
            camera: camera(10),
            size: [160, 90],
            jitter: false,
            retain: true,
          }),
        )
    },
    async step(tick: number, id: number, capture: boolean) {
      const v = views[id]
      if (tick > 10 && id === 0)
        await v.update({ world: sample(tick, path, cut), camera: camera(tick), jitter: tick === 17 })
      const frame = { time: tick / 60, delta: 1 / 60, cut: tick >= 18 }
      if (tick === 11 && id === 1) {
        // Only inject the known pre-submit rejection. Never retry an actual device error.
        const begin = device.begin
        const rejection = fault('frameDropped', [], 'deliberate pre-submit rejection')
        device.begin = (n) => {
          // Keep the backend encoder, including its prototype and private receiver.
          const encoder = begin.call(device, n)
          encoder.submit = () => {
            throw rejection
          }
          return encoder
        }
        try {
          v.render(frame)
          throw Error('B11 submitted')
        } catch (e) {
          if (e !== rejection) throw e
        } finally {
          device.begin = begin
        }
        return { tick, id: v.id, rejected: true }
      }
      v.render(frame)
      await device.idle()
      const m = v.inspect().metrics
      ensure(m['render.deformation.' + path] === 1, 'implementation changed')
      return {
        tick,
        id: v.id,
        bytes: m['render.deformation.bytes'],
        drawn: m['render.shadow.cascades.drawn'],
        retained: deformationUsage(device),
        readback: capture ? await inspect(v, tick, cut) : null,
      }
    },
    close() {
      renderer.dispose()
    },
  }
}
export const sequence = [
  [10, 0],
  [10, 1],
  [10, 2],
  [11, 0],
  [11, 1],
  [12, 0],
  [12, 1],
  [12, 2],
  [13, 0],
  [13, 1],
  [13, 2],
  [14, 0],
  [15, 0],
  [16, 0],
  [17, 0],
  [18, 0],
  [19, 0],
]
