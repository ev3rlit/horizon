/** Asks the lighting modules for numbers, without any geometry. */
import { frame, lightingSlots, surfaces, surfaceShading } from '../../src/features'
import { sceneData, sceneHost, type RenderScene, type RenderWorld } from '../../src/host'
import {
  extent,
  feature,
  module,
  pass,
  render,
  texture,
  wgsl,
  write,
  type Feature,
} from '../../src/index'
import type { V3 } from '../lighting-reference'

export const views = 16
export const rough = [0.05, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1]
export const furnace = {
  whitePlastic: { albedo: [1, 1, 1], metallic: 0, model: 0, parameter: 0 },
  whiteMetal: { albedo: [1, 1, 1], metallic: 1, model: 0, parameter: 0 },
  goldMetal: { albedo: [1, 0.7, 0.3], metallic: 1, model: 0, parameter: 0 },
  halfMetal: { albedo: [1, 1, 1], metallic: 0.5, model: 0, parameter: 0 },
  coat: { albedo: [1, 1, 1], metallic: 0, model: 1, parameter: 0xf2 / 255 },
  coatedMetal: { albedo: [1, 1, 1], metallic: 1, model: 1, parameter: 0xf4 / 255 },
  grooves: { albedo: [1, 1, 1], metallic: 1, model: 2, parameter: (2 * 64 + 9) / 255 },
  scattering: { albedo: [1, 1, 1], metallic: 0, model: 3, parameter: 1 },
  leaf: { albedo: [1, 1, 1], metallic: 0, model: 4, parameter: 0.4 },
} as const
export const areas: readonly (
  | Readonly<{ kind: 'rectangle'; center: V3; x: V3; y: V3 }>
  | Readonly<{ kind: 'sphere'; center: V3; radius: number }>
)[] = [
  { kind: 'rectangle', center: [0, 2, 0], x: [1, 0, 0], y: [0, 0, 1] },
  { kind: 'rectangle', center: [-1.5, 1, 0.2], x: [0, 0, 0.8], y: [0, 0.5, 0] },
  // Half of it is below the horizon.
  { kind: 'rectangle', center: [-3, 0, 0], x: [0, 0, 2], y: [0, 1.5, 0] },
  { kind: 'rectangle', center: [-1, 1.2, -1.4], x: [2, 0, 0.3], y: [0, 0.1, 0] },
  { kind: 'sphere', center: [-1, 1, 0], radius: 0.4 },
  { kind: 'sphere', center: [0.3, 1.2, 0.8], radius: 0.9 },
  { kind: 'sphere', center: [-2, 0.3, 0], radius: 0.8 },
]
export const lampMaterial = { albedo: [0.5, 0.5, 0.5], roughness: 0.5, metallic: 0 } as const
const lamp = { color: [1, 0.5, 0.25] as V3, candela: 100, range: 10 }
export const lamps = [
  { ...lamp, kind: 'point', id: 'bulb', position: [0, 2, 0] },
  { ...lamp, kind: 'point', id: 'globe', position: [0, 2, 0], radius: 0.5 },
  // Small against the lobe: lit as a point, and as a mix of a point and a sphere.
  { ...lamp, kind: 'point', id: 'small globe', position: [0, 2, 0], radius: 0.04 },
  { ...lamp, kind: 'point', id: 'lesser globe', position: [0, 2, 0], radius: 0.065 },
  {
    ...lamp,
    ...{ kind: 'spot', id: 'spot', position: [0, 2, 0], direction: [0, -1, 0], inner: 0.2, outer: 0.7 },
  },
  {
    ...lamp,
    ...{ kind: 'rectangle', id: 'window', position: [0, 2, 0], direction: [0.3, -1, 0] },
    ...{ right: [0, 0, 1], width: 1.5, height: 0.5 },
  },
  {
    ...lamp,
    ...{ kind: 'rectangle', id: 'slit', position: [0, 2, 0], direction: [0.3, -1, 0] },
    ...{ right: [0, 0, 1], width: 0.12, height: 0.05 },
  },
] as const satisfies RenderWorld['lights']
export const areaMaterials = [
  { albedo: [0.5, 0.5, 0.5], metallic: 0 },
  { albedo: [1, 0.7, 0.3], metallic: 1 },
] as const
const f = (value: number) => value.toFixed(6)
const v = (value: V3) => `vec3f(${value.map(f).join(', ')})`
const cases = Object.values(furnace)
const setup = wgsl`
  const ROUGH = array<f32, ${rough.length}>(${rough.map(f).join(', ')});
  fn sample_surface(albedo: vec3f, roughness: f32, metallic: f32, model: u32, parameter: f32) -> GBuffer {
    return GBuffer(albedo, 1.0, vec3f(0.0, 1.0, 0.0), roughness, metallic, model, parameter, 0.0, 0.0);
  }
  fn sample_view(column: u32) -> vec3f {
    let nv = (f32(column) + 0.5) / ${views}.0;
    return vec3f(sqrt(1.0 - nv * nv), nv, 0.0);
  }
`
const furnaceSurface = wgsl`
  ${setup}
  fn furnace_surface(id: vec3u) -> Shaded {
    const COLOR = array<vec3f, ${cases.length}>(${cases.map((c) => v(c.albedo)).join(', ')});
    const METAL = array<f32, ${cases.length}>(${cases.map((c) => f(c.metallic)).join(', ')});
    const MODEL = array<u32, ${cases.length}>(${cases.map((c) => `${c.model}u`).join(', ')});
    const EXTRA = array<f32, ${cases.length}>(${cases.map((c) => f(c.parameter)).join(', ')});
    let i = id.y / ${rough.length}u;
    return shading_surface(
      sample_surface(COLOR[i], ROUGH[id.y % ${rough.length}u], METAL[i], MODEL[i], EXTRA[i]),
      sample_view(id.x));
  }
`
const size = extent.fixed(views, rough.length * cases.length)
const numbers = feature(
  'test.numbers',
  { category: 'debug', description: 'Evaluates lighting for known inputs.' },
  texture('test.furnace', { format: 'rgba32float', size }),
  pass.image('test.furnace', {
    effect: true,
    description: 'Adds up what a surface sends back from light of 1 cd/m^2 from everywhere.',
    writes: [write('test.furnace', { as: 'sum' })],
    program: {
      uses: ['lighting.surface', 'gbuffer.codec', 'lighting.sampling'],
      code: wgsl`
        ${furnaceSurface}
        fn kernel(id: vec3u) -> Out {
          let s = furnace_surface(id);
          let count = 8192u;
          var sum = vec3f(0.0);
          // A third of the rays each along the lobe, along the coat and evenly over the sphere.
          let film = select(s.alpha, s.coat.y * s.coat.y, s.model == 1u);
          for (var i = 0u; i < 3u * count; i++) {
            let point = sampling_point(i / 3u, count);
            var l = vec3f(0.0);
            if (i % 3u == 2u) {
              let z = 1.0 - 2.0 * point.y;
              let r = sqrt(1.0 - z * z);
              l = vec3f(r * cos(6.2831853 * point.x), z, r * sin(6.2831853 * point.x));
            } else {
              let a = select(s.alpha, film, i % 3u == 1u);
              let facet = sampling_around(s.normal, sampling_ggx(point, a));
              if (dot(facet, s.view) <= 0.0) { continue; }
              l = reflect(-s.view, facet);
            }
            let h = normalize(l + s.view);
            let nh = h.y;
            var density = 1.0 / 12.5663706;
            if (nh > 0.0) {
              let scale = nh / max(4.0 * dot(h, s.view), 1e-6);
              density += scale * (brdf_test_ggx(nh, s.alpha) + brdf_test_ggx(nh, film));
            }
            sum += shading_light(s, l, 0.0) / density / f32(count);
          }
          return Out(vec4f(sum, 1.0));
        }
        fn brdf_test_ggx(nh: f32, alpha: f32) -> f32 {
          let a = nh * alpha;
          let k = alpha / (1.0 - nh * nh + a * a);
          return k * k / 3.14159265;
        }
      `,
    },
  }),
  texture('test.ambient', { format: 'rgba32float', size }),
  pass.image('test.ambient', {
    effect: true,
    writes: [write('test.ambient', { as: 'sum' })],
    program: {
      uses: ['lighting.surface', 'gbuffer.codec', 'lighting.surroundings'],
      code: wgsl`
        ${furnaceSurface}
        fn kernel(id: vec3u) -> Out {
          let s = furnace_surface(id);
          let around = Surroundings(s.normal, 1.0, vec4f(0.0), vec4f(0.0));
          return Out(vec4f(ambient_reflected(s, vec3f(0.0), around), 1.0));
        }
      `,
    },
  }),
  texture('test.areas', {
    format: 'rgba32float',
    size: extent.fixed(views * areaMaterials.length, rough.length * areas.length),
  }),
  pass.image('test.areas', {
    effect: true,
    writes: [write('test.areas', { as: 'light' })],
    program: {
      uses: ['lighting.surface', 'gbuffer.codec', 'lighting.area'],
      code: wgsl`
        ${setup}
        fn kernel(id: vec3u) -> Out {
          var surface = sample_surface(${v(areaMaterials[0].albedo)}, 0.0, 0.0, 0u, 0.0);
          if (id.x >= ${views}u) { surface = sample_surface(${v(areaMaterials[1].albedo)}, 0.0, 1.0, 0u, 0.0); }
          surface.roughness = ROUGH[id.y % ${rough.length}u];
          let s = shading_surface(surface, sample_view(id.x % ${views}u));
          var light = vec3f(0.0);
          switch id.y / ${rough.length}u {
            ${areas
              .map((area, i) =>
                area.kind === 'sphere'
                  ? `case ${i}u: { light = area_ball(s, ${v(area.center)}, ${f(area.radius)}); }`
                  : `case ${i}u: { light = area_rectangle(s, ${v(area.center)}, ${v(area.x)}, ${v(area.y)}); }`,
              )
              .join('\n')}
            default: {}
          }
          return Out(vec4f(light, 1.0));
        }
      `,
    },
  }),
  texture('test.lamps', { format: 'rgba32float', size: extent.fixed(8, lamps.length) }),
  pass.image('test.lamps', {
    effect: true,
    description: 'Each lamp on a surface that lies further and further away from it along x.',
    writes: [write('test.lamps', { as: 'light' })],
    program: {
      uses: ['lighting.surface', 'gbuffer.codec', 'lighting.local'],
      code: wgsl`
        ${setup}
        fn kernel(id: vec3u) -> Out {
          let s = shading_surface(
            sample_surface(vec3f(${lampMaterial.albedo[0]}), ${lampMaterial.roughness}, 0.0, 0u, 0.0), sample_view(8u));
          return Out(vec4f(local_unshadowed(s, vec3f(f32(id.x) * 0.5, 0.0, 0.0) - view.origin, id.y), 1.0));
        }
      `,
    },
  }),
  texture('test.sky', { format: 'rgba32float', size: extent.fixed(32, 1 + rough.length) }),
  pass.image('test.sky', {
    effect: true,
    writes: [write('test.sky', { as: 'light' })],
    program: {
      uses: ['sky.irradiance', 'environment.radiance'],
      code: wgsl`
        fn kernel(id: vec3u) -> Out {
          let angle = (f32(id.x) + 0.5) / 32.0 * 3.14159265;
          let d = normalize(vec3f(0.6 * sin(angle), cos(angle), -0.8 * sin(angle)));
          if (id.y == 0u) { return Out(vec4f(sky_irradiance(d), 1.0)); }
          return Out(vec4f(environment_radiance(vec3f(0.0), d, f32(id.y - 1u) / ${rough.length - 1}.0), 1.0));
        }
      `,
    },
  }),
)
/** Bands 0 to 2, whose irradiance is known: 1 in red, 1 + y / 2 in green, x y / 2 + 1 in blue. */
const bands = feature(
  'test.sky',
  { category: 'sky', description: 'A sky made of low spherical harmonics.' },
  module('test.bands', {
    description: 'Fills the sky.',
    fills: 'sky.radiance',
    code: wgsl`
      fn sky_radiance(direction: vec3f, roughness: f32) -> vec3f {
        return vec3f(1.0, 1.0 + 0.5 * direction.y, 1.0 + 0.5 * direction.x * direction.y);
      }
    `,
  }),
)
const common = [sceneData({ textureSize: 4 }), frame(), surfaces()]
export const evenDocument = (shading: Feature) =>
  render.define('lighting.numbers', ...common, shading, lightingSlots({ sky: [1, 1, 1] }), numbers)
export const skyDocument = (environment: Feature) =>
  render.define(
    'lighting.sky',
    ...common,
    surfaceShading(),
    lightingSlots(),
    environment,
    bands,
    numbers,
  )
export const emptyWorld = {
  id: 'empty',
  revision: 1,
  meshes: [],
  textures: [],
  surfaces: [],
  instances: [],
  lights: [],
  environment: {},
}
export default {
  document: evenDocument(surfaceShading()),
  world: { ...emptyWorld, lights: lamps },
  camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], fov: 1, near: 0.1 },
  size: [64, 64],
  modules: [sceneHost()],
} satisfies RenderScene
