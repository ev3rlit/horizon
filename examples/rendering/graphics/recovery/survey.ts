import { axis, compileField, lattice, scalarField, space, type FieldPlan } from 'everlight-engine/field'
import { render } from '@everlight/rendering'
import type { Device } from '@everlight/rendering/device'
import * as f from '@everlight/rendering/features'
import { color, defineMaterial, layer, mask, surface } from '@everlight/rendering/material'
import {
  boxMesh,
  createRenderer,
  sceneHost,
  sceneData,
  type RenderWorld,
} from '@everlight/rendering/host'
import { take } from '../ground'
import { packed, type Clock } from './motion'

export const scenes = ['plain', 'stones', 'mixed', 'reverse', 'dim'] as const
export type Survey = (typeof scenes)[number]
const stations = [
  [0, 0, 0],
  [2800, 0, 0],
  [2800, -0.1, -0.3],
  [2800, 0, 0],
  [0, 0, 0],
] as const
export const surveyCount = (mode: Survey) =>
  mode === 'plain' || mode === 'stones' ? stations.length : 1
const region = space('slope', 'm')
const size = [17, 17] as const
const start: f.GroundWindow = {
  space: region.id,
  revision: 0,
  centerXZ: [0, 0],
  cells: 64,
  edgeCells: 4,
  protectedRadiusM: 2.6,
  stepM: 0.1,
}
const baseHeight = (x: number, z: number) =>
  0.78 * x + 0.18 * (1 - Math.cos(1.6 * x)) + 0.07 * z + 0.1 * Math.sin(1.8 * z)
const fullHeight = (x: number, z: number) =>
  baseHeight(x, z) + 0.028 * Math.cos(6 * x) + 0.012 * Math.sin(5 * z)

function fieldAt(
  x: number,
  z: number,
  n: number,
  step: number,
  sample: (x: number, z: number) => number,
) {
  const half = ((n - 1) * step) / 2
  const line = (o: number) => axis(o - half, o + half, n)
  const values = Array.from({ length: n * n }, (_, i) =>
    sample(x + (i % n) * step - half, z + Math.floor(i / n) * step - half),
  )
  return compileField(scalarField(lattice(region, line(x), line(z)), 'm', values, { edge: 'clamp' }))
}
function raster({
  ir: {
    lattice: { x, z },
    values,
  },
}: FieldPlan) {
  return f.createRaster(
    {
      columns: x.count,
      rows: z.count,
      origin: [x.min, z.min],
      spacing: (x.max - x.min) / (x.count - 1),
    },
    Float32Array.from(values),
  )
}
const scatter = take(
  f.compileScatter({
    id: 'outer',
    mesh: 'box',
    surface: 'stone',
    seed: 113,
    revision: 1,
    spacing: 0.145,
    density: 0.61,
    minDistance: 0.115,
  }),
)
function sites(origin: number, fine: FieldPlan) {
  const ground = f.groundOf(raster(fine), { filter: 'linear' })
  const query = (a: number, b: number) =>
    take(
      scatter.place(
        {
          minX: origin + a,
          maxX: origin + b,
          minZ: -1.1,
          maxZ: 1.1,
        },
        { ground },
      ),
    )
  const entire = query(-2.15, 1)
  const tiled = [...query(-2.15, 0), ...query(0, 1)]
  const compare = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  if (JSON.stringify([...entire].sort(compare)) !== JSON.stringify(tiled.sort(compare)))
    throw Error('Scatter changed at a tile edge')
  return entire
    .filter((item) => {
      const [wx, y, z] = item.position!
      const x = wx - origin
      const radius = Math.hypot(x, z)
      const px = 90 / 0.28 / (3.2 - y - 0.12)
      return radius >= 0.65 && radius < 2.15 && Math.abs(x * px) < 147 && Math.abs(z * px) < 77
    })
    .map((item) => {
      const [x, y, z] = item.position!
      return { ...item, position: [x, y + 0.06, z] as const, scale: [0.064, 0.12, 0.064] as const }
    })
}

export function station(i: number) {
  const [origin, dx, dz] = stations[i]
  const window = f.moveGroundWindow(start, origin + dx, dz, i + 1)
  const base = fieldAt(origin, 0, 17, 0.8, (x, z) => baseHeight(x - origin, z))
  const fine = fieldAt(...window.centerXZ, 65, 0.1, (x, z) => fullHeight(x - origin, z))
  const cut = take(f.planGround({ base, fine, window, relief: 0.15 }))
  const bed = raster(cut.bed)
  const detail = raster(cut.detail)
  const masks = take(
    f.deriveGroundMasks(
      {
        bed,
        moisture: f.createRaster(
          bed,
          bed.data.map((_, k) => 0.5 + 0.4 * Math.sin((k % 17) * 1.7 + Math.floor(k / 17))),
        ),
      },
      { slope: [0, 1.4], curvature: [-0.6, 0.6], wetness: [-2, 4] },
    ),
  )
  return { origin, window, bed, detail, masks, gravel: sites(origin, fine) }
}

function mixHit() {
  return f.opaqueHit({
    id: 'survey.solids',
    passId: 'survey.hit',
    description: 'A near-plane shell and a sphere touching the slope.',
    program: {
      uses: ['frame.position', 'gbuffer.codec'],
      code: `
    struct Impact {
      @builtin(frag_depth) depth:f32,
      @location(0) albedo:vec4f,
      @location(1) normal:vec4f,
      @location(2) material:vec4f,
      @location(3) motion:vec4f,
    }
    fn cross_shell(ray:vec3f,c:vec3f,r:f32)->f32{
      let mid=dot(c,ray);
      let sq=r*r-dot(c,c)+mid*mid;
      if (sq<0.0) {return 1e6;}
      let entry=mid-sqrt(sq);
      let leave=mid+sqrt(sq);
      let forward=dot(ray,view.forward);
      if(entry*forward>=view.near){return entry;}
      if(leave*forward>=view.near){return leave;}
      return 1e6;
    }
    @fragment fn fragment(in:Screen)->Impact{
      let ray=frame_ray(in.uv);
      let a=vec3f(-0.014,-0.052,-0.005);
      let b=vec3f(0.18,-2.95,0.21);
      let ta=cross_shell(ray,a,0.0145);
      let tb=cross_shell(ray,b,0.33);
      let t=min(ta,tb);
      if(t>=1e6){discard;}
      let p=ray*t;
      let n=normalize(p-select(b,a,ta<tb));
      let facing=select(n,-n,dot(n,ray)>0.0);
      return Impact(view.near/dot(p,view.forward),vec4f(0.11,0.35,0.58,1.0),
        gbuffer_pack_normal(facing,0.32,0.625),
        gbuffer_pack_material(MODEL_STANDARD,0.0,0.0,0.0),vec4f(0.0));
    }`,
    },
  })
}

function map(mode: Survey) {
  const soil = surface.layers(
    surface.of({ color: color.hex('#775743'), roughness: 0.8 }),
    layer(surface.of({ color: color.hex('#283749'), roughness: 0.33 }), mask.slot('ground.slope')),
    layer(surface.of({ color: color.hex('#b3ad98'), roughness: 0.58 }), mask.slot('ground.curvature')),
  )
  const terrain = render.define(
    'land',
    f.groundDocument(
      { size, quads: 8, refinement: 3, relief: 0.15, filter: 'linear', patches: 512 },
      start,
    ),
    f.groundMaskDocument(size),
    f.terrainMaterial(defineMaterial('soil', surface.wet(soil, mask.slot('environment.wetness')))),
  )
  const parts = [
    f.geometry({ occlusion: false, counters: false }),
    ...(surveyCount(mode) === 1 ? [mixHit()] : []),
    terrain,
  ]
  return render.define(
    'survey',
    sceneData({ textureSize: 4 }),
    f.frame(),
    f.environmentSlots(),
    f.surfaces(),
    f.standardMaterial('standard'),
    ...(mode === 'reverse' ? parts.reverse() : parts),
    f.lightingSlots(),
    f.surfaceShading(),
    f.deferredLighting(),
    f.bilinearResolve(),
    f.simpleToneMap(),
    f.present(),
  )
}

export const surveyPlanes = [
  'scene.depth',
  'gbuffer.normal',
  'gbuffer.material',
  'gbuffer.albedo',
  'gbuffer.motion',
  'scene.color',
  'display.color',
] as const
export async function survey(device: Device, mode: Survey, clock?: Clock) {
  let region = station(0)
  const box = boxMesh('box', 1)
  const world = (): RenderWorld => ({
    id: 'survey',
    revision: region.window.revision,
    meshes: [box],
    textures: [],
    environment: {},
    surfaces: [
      {
        id: 'stone',
        program: 'standard',
        baseColor: [0.65, 0.24, 0.08, 1],
        roughness: 0.375,
        metallic: 0.25,
      },
    ],
    instances:
      mode === 'stones'
        ? region.gravel
        : [
            {
              id: 'intersect',
              surface: 'stone',
              mesh: 'box',
              scale: [0.7, 0.37, 0.6],
              position: mode === 'plain' ? [region.origin, -15, 0] : [0.48, 0.62, 0.15],
            },
          ],
    lights: [
      {
        id: 'sun',
        kind: 'directional',
        direction: [0.3, -1, -0.3],
        illuminance: mode === 'dim' ? 250 : 1000,
        color: [1, 1, 1],
      },
    ],
  })
  const camera = () =>
    ({
      position: [region.origin, 3.2, 0],
      rotation: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2],
      near: 0.04,
      fov: 2 * Math.atan(0.28),
      aperture: 1,
      shutter: 1 / 120,
      iso: 120,
    }) as const
  const document = map(mode)
  take(f.checkFrame(document, device.capabilities))
  const renderer = createRenderer({
    device,
    modules: [
      sceneHost(),
      f.terrainHost({ material: 'soil' }),
      f.fieldHost({
        rasters: {
          'terrain.heights': () => region.bed,
          'ground.offset': () => region.detail,
          'ground.masks': () => region.masks,
        },
      }),
    ],
  })
  try {
    const view = await renderer.view({
      id: 'survey',
      world: world(),
      camera: camera(),
      document,
      size: [320, 180],
      retain: true,
    })
    let next = 0
    return {
      async frame(seq: number) {
        if (seq !== next++ || seq >= surveyCount(mode)) throw Error('Survey sequence')
        if (seq) {
          region = station(seq)
          await view.update({ world: world(), camera: camera() })
        }
        for (const offset of [0, 1]) {
          clock?.reset(true)
          view.render({ time: (seq * 2 + offset) / 60, delta: offset / 60, cut: !offset })
          await device.idle()
        }
        const { passes, execution, metrics } = view.inspect()
        const ran = passes.filter((p) => p.state === 'ran').map((p) => p.pass)
        const writers = ran.filter((id) => ['geometry.draw', 'survey.hit', 'terrain.draw'].includes(id))
        if (
          execution.warnings.length ||
          ran.filter((id) => id === 'present.show').length !== 1 ||
          ran.filter((id) => id === 'toneMapping.simple').length !== 1
        )
          throw Error('Unexpected survey frame')
        const captures: Record<string, ReturnType<typeof packed>> = {}
        if (clock) for (const id of surveyPlanes) captures[id] = packed(await view.capture(id))
        const { origin, window, gravel } = region
        return {
          seq,
          origin,
          window,
          gravel,
          writers,
          seen: metrics['render.terrain.drawn.seen'],
          bytes: metrics['render.resource.allocated.bytes'],
          captures,
        }
      },
      close() {
        renderer.dispose()
      },
    }
  } catch (error) {
    renderer.dispose()
    throw error
  }
}
