import { frame, present, simpleToneMap, surfaces } from '../../src/features'
import {
  createRaster,
  editRaster,
  fieldHost,
  rasterFeature,
  type Raster,
} from '../../src/features/field'
import {
  color,
  createMaterialPageHost,
  field,
  materialOpticalPass,
  surface,
  type OpticalLayer,
} from '../../src/features/material'
import { sceneData, sceneHost, type RenderScene } from '../../src/host'
import { extent, feature, lifetime, pass, read, render, texture, write } from '../../src/index'

export const grid = { width: 16, height: 16, extentM: [1, 1] } as const
const x = field.coordinate('x'),
  y = field.coordinate('y')
export const coupon = surface.of({
  color: color.mix([0.125, 0.25, 0.5], [0.875, 0.5, 1], field.add(0.5, x)),
  roughness: field.add(0.5, field.multiply(y, 0.375)),
  metallic: field.add(0.5, field.multiply(x, 0.75)),
  relief: field.add(0.5, field.add(field.multiply(x, 0.25), field.multiply(y, 0.375))),
  depth: 0.125,
})
const atlas = createMaterialPageHost('coupon.atlas', {
  surface: coupon,
  extentM: grid.extentM,
  coarsest: 1,
  interior: 8,
  border: 1,
  edge: 'repeat',
  budgetBytes: 256 * 1024,
  maxPages: 5,
})
export const layers: readonly OpticalLayer[] = [
  { kind: 'coat', weight: 0.6, roughness: 0.125 },
  { kind: 'anisotropic', weight: 0.75, axis: [0, 1], roughness: 0.25 },
  { kind: 'cloth', weight: 0.125 },
  { kind: 'film', weight: 0.8, thicknessNm: 375, ior: 1.6, substrateIor: 1.25 },
  { kind: 'thin', weight: 0.4, absorption: 80, thicknessM: 0.005, ior: 1.5 },
  { kind: 'subsurface', weight: 0.5, thicknessM: 0.002, radiusM: 0.001 },
]
const base = createRaster({ columns: 16, rows: 16, origin: [0, 0], spacing: 1 })
const edit = (r: Raster, x: number, y: number, value: number) =>
  editRaster(r, { x, y, width: 1, height: 1 }, () => value)
const a = edit(base, 2, 3, 1)
const b = edit(base, 11, 8, 0.5)
export const child = edit(b, 9, 10, 0.25)
const branch = fieldHost({
  rasters: { 'coupon.edits': ({ frame }) => [a, b, child][Math.min(frame, 2)] },
})

const probes = feature(
  'coupon.probes',
  { category: 'test', description: 'Read a paged chart and layered optical response.' },
  ...['coupon.frame', 'coupon.rays', 'coupon.energy'].map((id) =>
    texture(id, { format: 'rgba16float', size: extent.output(), lifetime: lifetime.frame() }),
  ),
  pass.image('coupon.lookup', {
    reads: [read('coupon.edits', { as: 'edits' })],
    writes: [
      write('scene.resolved', { as: 'color', stage: 'resolve' }),
      write('coupon.frame', { as: 'normal_height' }),
      write('coupon.rays', { as: 'optical_input' }),
    ],
    program: {
      uses: atlas.surface.uses,
      code: `
      fn kernel(id: vec3u) -> Out {
        let uv = (vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy);
        let sign_ = select(1.0, -1.0, id.x >= 8u);
        let input = SurfaceInput(vec3f(0.0), vec3f(0.0,0.0,1.0), vec4f(1.0,0.0,0.0,sign_),
          uv, vec4f(1.0), 0u, 0u, true, vec2f(0.0), vec2f(0.0), 0.0625);
        let m = ${atlas.surface.code};
        let mask_value = textureLoad(edits, vec2i(id.xy), 0).x;
        let ray = vec4f(uv.x, uv.y * 2.0, 400.0 + f32(id.x) * 15.0, 0.25);
        return Out(vec4f(m.roughness, m.metallic, m.color.r, mask_value),
          vec4f(matter_normal(input, m), m.relief * m.depth), ray);
      }`,
    },
  }),
  {
    ...materialOpticalPass('coupon.optics', { input: 'coupon.rays', output: 'coupon.energy', layers }),
    effect: true,
  },
)

export default {
  document: render.define(
    'procedural.runtime',
    sceneData({ textureSize: 4 }),
    frame(),
    surfaces(),
    rasterFeature('coupon.edits', { size: [16, 16], precision: 'full' }),
    atlas.feature,
    probes,
    simpleToneMap(),
    present(),
  ),
  world: {
    id: 'empty',
    revision: 1,
    meshes: [],
    textures: [],
    surfaces: [],
    instances: [],
    lights: [],
    environment: {},
  },
  camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], fov: 1, near: 0.1 },
  size: [16, 16],
  modules: [sceneHost(), atlas.host, branch],
} satisfies RenderScene
