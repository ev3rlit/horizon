import {
  debugView,
  extent,
  f32,
  input,
  lifetime,
  mat4x4f,
  module,
  pass,
  read,
  sampler,
  texture,
  u32,
  uniformArray,
  vec2f,
  vec3f,
  wgsl,
  write,
} from '../../ir/build'
import { implementation } from '../../ir/compose'
import { defineFeature, parameter } from '../../ir/feature'
import type { Module } from '../../ir/types'
import { instanceFlag } from '../../scene/layout'
import { cullingModules, cullInstances } from '../common/culling'
import { sampling } from './brdf'
import { blurCode, cube, harmonics, projectCode, reduceCode } from './sphere'

const smooth = sampler({ filter: 'linear', mip: 'linear' })
/** Width of the smallest map, for a roughness of 1, and of the cube that irradiance is summed over. */
const smallest = 8
const faces = [0, 1, 2, 3, 4, 5] as const
const seen = 'probes.seen'

/** Captures the surroundings of the reflection probes of the world and lights what is near them.
 * Reflections are corrected for the box of the probe, and the sky stays outside of the capture, so
 * it can change without a new one. `probeHost` decides what is captured when. */
export const reflectionProbes = defineFeature({
  id: 'lighting.probes',
  category: 'lighting',
  description: 'Local reflections and light from captures of the surroundings.',
  parameters: {
    count: parameter.choice(8, [1, 2, 4, 8, 16], 'Probes that are kept. The nearest ones count.'),
    size: parameter.choice(128, [64, 128, 256], 'Width of the map of all directions of a probe.', {
      unit: 'texel',
    }),
    samples: parameter.choice(32, [16, 32, 64, 128], 'Rays per texel of the blurred maps.'),
    faces: parameter.choice(
      1,
      [1, 2, 3, 6],
      'Sixths of a probe to draw per frame. More are captured sooner and cost more at once.',
    ),
    bounces: parameter.integer(
      2,
      'Captures of each probe after a change. Each adds one reflection between surfaces.',
      { minimum: 1, maximum: 8 },
    ),
    always: parameter.boolean(
      false,
      'Captures one probe after another without end, for a world that changes all the time.',
    ),
    distance: parameter.number(100, 'Reach of a capture. Things further away are left to the sky.', {
      ...{ minimum: 1, maximum: 100000 },
      unit: 'm',
    }),
    irradiance: parameter.boolean(
      true,
      'Also lights diffuse surfaces, through probe.irradiance. Turn it off when another feature fills that.',
    ),
  },
  build: ({ count, size, samples, irradiance }) => {
    const face = size / 2
    const levels = Math.log2(size / smallest) + 1
    const chain = Math.log2(face / smallest) + 1
    const range = Array.from({ length: levels }, (_, i) => i)
    const list = cullInstances({
      id: seen,
      planes: input('probes.planes'),
      when: input('probes.active'),
      without: instanceFlag.dynamic,
      pad: 1,
    })
    const shared = { levels, size, count }
    return [
      ...cullingModules,
      cube,
      sampling,
      harmonics,
      texture('probes.cube', {
        description: 'What the probe that is captured now sees.',
        format: 'rgba16float',
        shape: 'cube',
        size: extent.fixed(face, face),
        mips: chain,
        lifetime: lifetime.persistent(),
        meaning: 'rgb luminance, cd/m^2; a 1 where something hides the sky; both 0 elsewhere',
      }),
      texture('probes.depth', {
        description: 'Depth of the faces of the capture.',
        format: 'depth32float',
        shape: '2d-array',
        size: extent.fixed(face, face, 6),
      }),
      texture('probes.maps', {
        description:
          'One row per probe with octahedral maps of growing roughness side by side, each half as wide as the one before and with a border of one texel.',
        format: 'rgba16float',
        size: extent.fixed(size * 2, size * count),
        lifetime: lifetime.persistent(),
        meaning: 'like probes.cube, blurred',
      }),
      texture('probes.harmonics', {
        description: 'Irradiance around each probe, one row each.',
        format: 'rgba16float',
        size: extent.fixed(9, count),
        lifetime: lifetime.persistent(),
        stages: ['known', 'captured'],
        meaning:
          'coefficients of real spherical harmonics; rgb lx, a the same for the covered share times pi',
      }),

      // A probe that is new knows only that its surroundings hide the sky. Without that the first
      // capture of a closed room would show the light of the sky on its walls.
      pass.raster('probes.forget', {
        description: 'Empties the irradiance of a probe that is captured for the first time.',
        when: input('probes.fresh'),
        viewport: input('probes.harmonicsRow'),
        writes: [write('probes.harmonics', { as: 'color', stage: 'known', mode: 'modify' })],
        program: wgsl`
          @fragment
          fn fragment(in: Screen) -> Out {
            // The first coefficient of a constant of 1, times pi.
            return Out(vec4f(0.0, 0.0, 0.0, select(0.0, 11.1366559, in.position.x < 1.0)));
          }
        `,
      }),

      lookup({ ...shared, name: 'known', stage: 'known' }),
      lookup({ ...shared, name: 'probes', stage: 'captured' }),
      module('probes.capture', {
        description: 'Light of a surface as a probe sees it, with what earlier captures found.',
        uses: [
          ...['gbuffer.codec', 'lighting.surface', 'lighting.sun', 'lighting.local', 'sun.visibility'],
          ...['probes.known', 'sky.irradiance'],
        ],
        code: wgsl`
          fn capture_light(surface: GBuffer, p: vec3f, v: vec3f) -> vec3f {
            let s = shading_surface(surface, v);
            let around = known_irradiance(p, s.normal);
            let light = around.rgb + sky_irradiance(s.normal) * (1.0 - around.a);
            // Mirrors count as diffuse here, as in the captures of Unreal: what they show from the
            // probe is wrong for everybody else.
            let sun = sun_reflected(s, p, sun_visibility(p, s.normal));
            return sun + local_light(s, p, s.normal, sun)
              + (s.diffuse + s.specular) * light * (surface.occlusion * ${1 / Math.PI});
          }
        `,
      }),
      ...list.shared,
      implementation('compute', { needs: ['compute'] }, ...list.compute),
      implementation('host', {}, ...list.host),
      ...faces.map((i) => drawFace(i, list)),
      ...Array.from({ length: chain - 1 }, (_, i) => i + 1).map((mip) =>
        pass.image(`probes.cube${mip}`, {
          when: input('probes.complete'),
          reads: [read('probes.cube', { as: 'finer', mip: mip - 1 })],
          writes: [write('probes.cube', { as: 'light', mip })],
          samplers: { smooth_: smooth },
          program: { uses: ['lighting.cube'], code: reduceCode },
        }),
      ),
      ...range.map((level) =>
        pass.raster(`probes.maps${level}`, {
          description: 'Blurs the capture for one roughness.',
          when: input('probes.complete'),
          viewport: input(`probes.map${level}`),
          reads: [read('probes.cube', { as: 'sharp' })],
          writes: [write('probes.maps', { as: 'light', mode: 'modify', commutes: true })],
          samplers: { smooth_: smooth },
          uniforms: {
            corner: vec2f(input(`probes.corner${level}`)),
            inner: f32((size >> level) - 2, 'texel'),
            alpha: f32((level / (levels - 1)) ** 2),
          },
          program: {
            uses: ['lighting.sampling', 'math.octahedral'],
            code: wgsl`
              ${blurCode({ samples, face, last: chain - 1 })}
              @fragment
              fn fragment(in: Screen) -> Out {
                var e = (in.position.xy - u.corner - 1.0) / u.inner * 2.0 - 1.0;
                // The border continues the map beyond its folded edges.
                if (abs(e.x) > 1.0) { e = vec2f(sign(e.x) * 2.0 - e.x, -e.y); }
                if (abs(e.y) > 1.0) { e = vec2f(-e.x, sign(e.y) * 2.0 - e.y); }
                return Out(blurred(octahedral_decode(e), u.alpha));
              }
            `,
          },
        }),
      ),
      pass.raster('probes.harmonics', {
        description: 'Sums the irradiance of the capture.',
        when: input('probes.complete'),
        viewport: input('probes.harmonicsRow'),
        reads: [read('probes.cube', { as: 'sharp', mip: chain - 1 })],
        writes: [write('probes.harmonics', { as: 'light', stage: 'captured', mode: 'modify' })],
        samplers: { smooth_: smooth },
        program: {
          uses: ['lighting.cube', 'lighting.harmonics'],
          code: wgsl`
            ${projectCode(smallest)}
            @fragment
            fn fragment(in: Screen) -> Out {
              return Out(projected(u32(in.position.x)));
            }
          `,
        },
      }),
      module('probes.reflection', {
        description: 'Reflections of the probes around a point.',
        fills: 'environment.probes',
        uses: ['probes.probes'],
        code: wgsl`
          fn environment_probes(p: vec3f, direction: vec3f, roughness: f32) -> vec4f {
            return probes_radiance(p, direction, roughness);
          }
        `,
      }),
      ...(irradiance
        ? [
            module('probes.irradiance', {
              description: 'Irradiance of the probes around a point.',
              fills: 'probe.irradiance',
              uses: ['probes.probes'],
              code: wgsl`
                fn probe_irradiance(p: vec3f, n: vec3f) -> vec4f {
                  let light = probes_irradiance(p, n);
                  return vec4f(light.rgb / max(light.a, 1e-4), light.a);
                }
              `,
            }),
          ]
        : []),
      debugView('probes', {
        description: 'The maps of all probes after the exposure: one row each, rougher to the right.',
        resource: 'probes.maps',
        show: 'pow(saturate(value.rgb * view.exposure), vec3f(1.0 / 2.2))',
      }),
    ]
  },
})

/** Draws what lies in one of six directions, lit by everything but what this frame captures. */
export const drawFace = (i: number, list: ReturnType<typeof cullInstances>, radial = false) =>
  pass.raster(`probes.face${i}`, {
    description: 'Draws a sixth of the surroundings of a probe.',
    when: input(`probes.face${i}`),
    materials: 'opaque',
    writes: [
      write('probes.cube', { as: 'color', layer: i, mip: 0, clear: [0, 0, 0, 0] }),
      ...(radial ? [write('lighting.faces', { as: 'radial', layer: i, clear: [0, 0, 0, 1] })] : []),
    ],
    depth: { resource: 'probes.depth', layer: i, clear: 0 },
    // A cube is seen from inside, which mirrors it and turns the triangles around.
    cull: 'front',
    vertices: [
      {
        buffer: 'scene.vertices',
        attributes: ['position', 'color', 'normal', 'tangent', 'uv'].map((field, location) => ({
          location,
          field,
        })),
      },
    ],
    indices: 'scene.indices',
    draw: { kind: 'indirect', args: list.draws, count: input('scene.draws.count') },
    uniforms: {
      probe_matrix: mat4x4f(input(`probes.matrix${i}`)),
      probe_center: vec3f(input('probes.center'), 'm'),
      ...(radial ? { probe_radius: f32(input('lighting.radius'), 'm') } : {}),
    },
    program: {
      uses: [
        ...[list.module, 'scene.transforms', 'scene.directions', 'surface.types', 'surface.input'],
        ...['material.surface', 'material.offset', 'probes.capture', 'gbuffer.codec'],
      ],
      code: wgsl`
        struct Vertex {
          @builtin(position) position: vec4f,
          @location(0) place: vec3f,
          @location(1) normal: vec3f,
          @location(2) tangent: vec4f,
          @location(3) uv: vec2f,
          @location(4) color: vec4f,
          @location(5) @interpolate(flat) instance: u32,
        }
        @vertex
        fn vertex(
          @location(0) p: vec3f, @location(1) color_bits: u32, @location(2) normal_bits: u32,
          @location(3) tangent_bits: u32, @location(4) uv: vec2f, @builtin(instance_index) index: u32,
        ) -> Vertex {
          let id = ${list.instance}(draw.index, index);
          let color = scene_color(color_bits);
          let normal = scene_normal(id, scene_direction(normal_bits));
          let still = scene_position(id, p);
          let place = still + material_offset(VertexInput(still, normal, uv, color, id), view.time);
          let t = scene_tangent(tangent_bits);
          return Vertex(
            u.probe_matrix * vec4f(place - u.probe_center, 1.0),
            place, normal, vec4f(scene_rotate(id, t.xyz), t.w), uv, color, id);
        }
        @fragment
        fn fragment(in: Vertex, @builtin(front_facing) front: bool) -> Out {
          let surface = material_surface(surface_input(
            in.place, in.normal, in.tangent, in.uv, in.color,
            scene_instances[in.instance].surface, in.instance, !front));
          if (surface.alpha < 0.5) { discard; }
          let toward = normalize(u.probe_center - in.place);
          let light = capture_light(GBuffer(
            surface.albedo, surface.occlusion, surface.normal, surface.roughness, surface.metallic,
            surface.model, surface.transmission, surface.wetness, surface.reactive), in.place, toward);
          ${
            radial
              ? `
          let depth_ = distance(in.place,u.probe_center)/u.probe_radius;
          if (depth_ >= 1.0) { discard; }
          // Moving emissions are evaluated at the receiver, never held over six faces.
          return Out(vec4f(min(light, vec3f(60000.0)), 1.0),
            vec4f(min(light,vec3f(60000.0)),min(depth_,0.999)));
          `
              : 'return Out(vec4f(min(light + surface.emissive, vec3f(65000.0)), 1.0));'
          }
        }
      `,
    },
  })

type Lookup = Readonly<{
  /** Prefix of the functions. */
  name: 'known' | 'probes'
  stage: string
  levels: number
  size: number
  count: number
}>
/** Makes the module `probes.<name>`, which knows the probes as they are after a stage. */
const lookup = ({ name, stage, levels, size, count }: Lookup): Module => {
  const known = name === 'known'
  // A capture asks only for irradiance, and each texture counts against the units of WebGL 2.
  const radiance = known ? '' : radianceCode({ levels, size, count })
  return module(`probes.${name}`, {
    description: 'Mixes the probes around a point by their boxes, the smallest first.',
    uses: ['math.octahedral', 'lighting.harmonics'],
    reads: [
      read('probes.harmonics', { as: `${name}_harmonics`, stage }),
      ...(known ? [] : [read('probes.maps', { as: 'probes_maps' })]),
    ],
    samplers: known ? {} : { probes_smooth: sampler() },
    uniforms: {
      [`${name}_count`]: u32(input('probes.count')),
      [`${name}_centers`]: uniformArray('vec4f', count, input('probes.centers')),
      [`${name}_least`]: uniformArray('vec4f', count, input('probes.least')),
      [`${name}_most`]: uniformArray('vec4f', count, input('probes.most')),
      // While a probe was never captured only its own capture may ask for it.
      [`${name}_all`]: f32(known ? 1 : 0),
    },
    code: wgsl`
      /** How much a probe counts at a point: 1 in its box, less within the distance around it. */
      fn ${name}_weight(i: u32, p: vec3f) -> f32 {
        let ready = max(u.${name}_centers[i].w, u.${name}_all);
        let outside = max(max(u.${name}_least[i].xyz - p, p - u.${name}_most[i].xyz), vec3f(0.0));
        return ready * saturate(1.0 - length(outside) / max(u.${name}_least[i].w, 1e-4));
      }
      /** rgb lx, a the share of the light from above the surface that the sky does not give. */
      fn ${name}_irradiance(p: vec3f, n: vec3f) -> vec4f {
        var light = vec4f(0.0);
        var rest = 1.0;
        for (var i = 0u; i < u.${name}_count && rest > 0.004; i++) {
          let weight = ${name}_weight(i, p) * rest;
          if (weight <= 0.0) { continue; }
          for (var k = 0u; k < 9u; k++) {
            light += textureLoad(${name}_harmonics, vec2u(k, u32(u.${name}_most[i].w)), 0)
              * (harmonic(k, n) * weight);
          }
          rest -= weight;
        }
        light = max(light, vec4f(0.0));
        return vec4f(light.rgb, min(light.a * ${1 / Math.PI}, 1.0));
      }
      ${radiance}
    `,
  })
}

/** `fn probes_radiance`: what a surface at p sees in a direction. */
export const radianceCode = ({ levels, size, count }: Omit<Lookup, 'name' | 'stage'>) => wgsl`
  /** One map of a probe, from a direction. */
  fn probes_map(row: f32, d: vec3f, level: f32) -> vec4f {
    let width = ${size}.0 * exp2(-level);
    let corner = vec2f(2.0 * (${size}.0 - width), row * ${size}.0);
    let at = corner + 1.0 + (octahedral_encode(d) * 0.5 + 0.5) * (width - 2.0);
    return textureSampleLevel(
      probes_maps, probes_smooth, at / vec2f(${size * 2}.0, ${size * count}.0), 0.0);
  }
  fn probes_radiance(p: vec3f, d: vec3f, roughness: f32) -> vec4f {
    var light = vec4f(0.0);
    var rest = 1.0;
    for (var i = 0u; i < u.probes_count && rest > 0.004; i++) {
      let weight = probes_weight(i, p) * rest;
      if (weight <= 0.0) { continue; }
      let least = u.probes_least[i].xyz;
      let most = u.probes_most[i].xyz;
      // Lagarde and Zanuttini 2012: the reflection comes from where the ray leaves the box.
      let from_ = clamp(p, least, most);
      let away = select(vec3f(-1.0), vec3f(1.0), d >= vec3f(0.0)) * max(abs(d), vec3f(1e-6));
      let walls = max((most - from_) / away, (least - from_) / away);
      let hit = from_ + d * min(walls.x, min(walls.y, walls.z));
      let bent = hit - u.probes_centers[i].xyz;
      // The blur of a rough surface hides where exactly the light comes from.
      let toward = normalize(mix(normalize(bent + d * 1e-4), d, roughness * roughness));
      let level = saturate(roughness) * ${levels - 1}.0;
      let row = u.probes_most[i].w;
      light += weight * mix(
        probes_map(row, toward, floor(level)), probes_map(row, toward, ceil(level)), fract(level));
      rest -= weight;
    }
    return light;
  }
`
