import {
  debugView,
  extent,
  f32,
  input,
  lever,
  lifetime,
  module,
  pass,
  read,
  sampler,
  texture,
  u32,
  vec2f,
  wgsl,
  write,
} from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'
import { refraction } from './optics'

/** Gathers the light of the sun that waves bend onto the ground: every square of the surface is drawn
 * where its light lands, as bright as it got smaller, so no light is lost where sheets of it cross
 * (Shah et al. 2007). Fills `water.caustics` and `water.beams`. Needs `waterShading` and
 * `waterMesh`. */
export const waterCaustics = defineFeature({
  id: 'water.caustics',
  category: 'water',
  description: 'Light of the sun gathered by waves, on the ground and in the water around the camera.',
  parameters: {
    size: parameter.number(64, 'Width of the square of ground that is covered.', {
      minimum: 1,
      maximum: 4096,
      unit: 'm',
    }),
    resolution: parameter.choice(1024, [256, 512, 1024, 2048], 'Texels along it.'),
    squares: parameter.integer(384, 'Squares of the surface along it.', { minimum: 16, maximum: 2048 }),
    deepest: parameter.number(20, 'Depth from which on the light is even.', {
      minimum: 0.1,
      maximum: 200,
      unit: 'm',
    }),
  },
  build: ({ size, resolution, squares, deepest }) => {
    const levels = Math.log2(resolution) - 3
    const texel = size / resolution
    return [
      texture('water.caustics', {
        description: 'Light on the ground around the camera.',
        format: 'r16float',
        size: extent.fixed(resolution, resolution),
        mips: levels,
        lifetime: lifetime.frame(),
        meaning: 'light of the sun as a share of its mean',
      }),
      pass.raster('water.caustics', {
        description: 'Draws the surface where its light lands.',
        writes: [write('water.caustics', { as: 'gathered', blend: 'add', clear: [0, 0, 0, 0], mip: 0 })],
        cull: 'none',
        topology: 'triangle-strip',
        draw: { kind: 'vertices', count: 2 * (squares + 1), instances: input('water.causticRows') },
        uniforms: {
          center: vec2f(input('water.causticCenter'), 'm'),
          rows: u32(input('water.causticRows')),
        },
        program: {
          uses: [
            ...[
              'water.place',
              'water.current',
              'waves.detail',
              'waves.types',
              'water.look',
              'water.optics',
            ],
            ...['sun.light', 'terrain.height'],
          ],
          code: wgsl`
            struct Vertex {
              @builtin(position) position: vec4f,
              @location(0) q: vec2f,
            }
            fn slope_at(q: vec2f, step: f32, place: WaterPlace) -> vec2f {
              let dx = vec2f(step, 0.0);
              let dy = vec2f(0.0, step);
              if (!water_flows(place.flow)) {
                return water_slope(waves_detail(q, dx, dy, place.strength, place.depth));
              }
              let a = water_phase(place.flow, 0);
              let b = water_phase(place.flow, 1);
              return (water_slope(waves_detail(q + a.offset, dx, dy, place.strength, place.depth)) * a.weight
                + water_slope(waves_detail(q + b.offset, dx, dy, place.strength, place.depth)) * b.weight)
                * water_unison(a.weight);
            }
            @vertex
            fn vertex(@builtin(vertex_index) index: u32, @builtin(instance_index) row: u32) -> Vertex {
              // A little more than the map, for light that comes in from beside it.
              let step = ${(1.15 * size).toFixed(4)} / f32(u.rows);
              let column = f32(index >> 1u) * f32(u.rows) / ${squares}.0;
              let q = (vec2f(column, f32(row + (index & 1u))) - 0.5 * f32(u.rows)) * step + u.center;
              let place = water_place(q);
              let l = sun_toward();
              let dir = refract(-l, water_normal(slope_at(q, step, place)), ${(1 / refraction).toFixed(6)});
              let bent = dir.xz / max(-dir.y, 0.1);
              // Where the ground rises or falls, the light lands sooner or later.
              var depth = clamp(place.depth, 0.0, ${deepest.toFixed(4)});
              for (var i = 0; i < 2; i++) {
                depth = clamp(place.level - terrain_height(q + bent * depth), 0.0, ${deepest.toFixed(4)});
              }
              let at = (q + bent * depth - u.center) * ${(2 / size).toFixed(8)};
              return Vertex(vec4f(at.x, -at.y, 0.5, 1.0), q);
            }
            @fragment
            fn fragment(in: Vertex) -> Out {
              let a = dpdx(in.q);
              let b = dpdy(in.q);
              return Out(vec4f(abs(a.x * b.y - a.y * b.x) * ${(1 / texel ** 2).toFixed(6)}));
            }
          `,
        },
      }),
      ...Array.from({ length: levels - 1 }, (_, i) =>
        pass.image(`water.caustics${i + 1}`, {
          description: 'Means of larger squares.',
          reads: [read('water.caustics', { as: 'finer', mip: i })],
          writes: [write('water.caustics', { as: 'gathered', mip: i + 1 })],
          program: wgsl`
            fn kernel(id: vec3u) -> Out {
              let p = id.xy * 2u;
              return Out(0.25 * (textureLoad(finer, p, 0) + textureLoad(finer, p + vec2u(1u, 0u), 0)
                + textureLoad(finer, p + vec2u(0u, 1u), 0) + textureLoad(finer, p + 1u, 0)));
            }
          `,
        }),
      ),
      module('water.causticMap', {
        description: 'Reads the light on the ground.',
        uses: ['sun.light'],
        reads: [read('water.caustics', { as: 'caustic_map' })],
        samplers: { caustic_smooth: sampler() },
        uniforms: {
          caustic_center: vec2f(input('water.causticCenter'), 'm'),
          caustic_ground: f32(input('water.causticDepth'), 'm'),
        },
        code: wgsl`
          fn caustic_at(ground: vec2f, depth: f32, width: f32) -> f32 {
            let at = (ground - u.caustic_center) * ${(1 / size).toFixed(8)};
            let edge = 1.0 - smoothstep(0.4, 0.49, max(abs(at.x), abs(at.y)));
            let shallow = 1.0 - smoothstep(${(deepest * 0.5).toFixed(4)}, ${deepest.toFixed(4)}, depth);
            if (edge * shallow <= 0.0) { return 1.0; }
            let level = clamp(log2(max(width, 1e-4) * ${(1 / texel).toFixed(6)}), 0.0, ${levels - 1}.0);
            let light = textureSampleLevel(caustic_map, caustic_smooth, at + 0.5, level).r;
            return mix(1.0, light, edge * shallow);
          }
        `,
      }),
      module('water.causticLight', {
        description: 'Light that waves gather on the ground.',
        fills: 'water.caustics',
        uses: ['water.causticMap'],
        code: wgsl`
          fn water_caustics(p: vec3f, depth: f32) -> f32 {
            return caustic_at(p.xz, depth, length(p) * view.pixelAngle);
          }
        `,
      }),
      module('water.causticBeams', {
        description: 'Light that waves gather between the surface and the ground.',
        fills: 'water.beams',
        uses: ['water.causticMap', 'sun.light'],
        code: wgsl`
          fn water_beams(p: vec3f, depth: f32) -> f32 {
            // The map knows the light where it lands, so the ray of the sun is followed down there.
            let down = refract(-sun_toward(), vec3f(0.0, 1.0, 0.0), ${(1 / refraction).toFixed(6)});
            let rest = u.caustic_ground - depth;
            let light = caustic_at(p.xz + down.xz / max(-down.y, 0.1) * rest,
              0.0, length(p) * view.pixelAngle + 0.02);
            // Light has to go some way before it gathers.
            return mix(1.0, light, saturate(depth / max(0.35 * u.caustic_ground, 0.1)));
          }
        `,
      }),
      lever('water.caustics.rows', {
        description: 'Rows of squares of the surface whose light is followed.',
        controls: { kind: 'uniform', pass: 'water.caustics', name: 'rows' },
        levels: [squares / 4, squares / 2, squares].map(Math.round),
      }),
      debugView('water.caustics', {
        description: 'Light of the sun on the ground around the camera. Grey is its mean.',
        resource: 'water.caustics',
        show: 'vec3f(pow(value.r * 0.18, 1.0 / 2.2))',
      }),
    ]
  },
})
