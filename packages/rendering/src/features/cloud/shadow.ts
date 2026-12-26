import {
  cycle,
  debugView,
  extent,
  f32,
  lever,
  module,
  pass,
  read,
  sampler,
  texture,
  update,
  wgsl,
  write,
} from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'

/** Optical depth of the clouds towards the sun at four heights, in one map that ground, water, air,
 * fog and the clouds themselves share. It fills `cloud.transmittance`, `cloud.depth` and
 * `sky.sunlit`. */
export const cloudShadows = defineFeature({
  id: 'cloud.shadows',
  category: 'sky',
  description: 'Shadows of the clouds for everything below, between and above them.',
  parameters: {
    size: parameter.choice(512, [256, 512, 1024], 'Width of the map.', { unit: 'texel' }),
    range: parameter.number(40000, 'Width of the area around the camera; the map repeats beyond.', {
      minimum: 1000,
      maximum: 1e6,
      unit: 'm',
    }),
    step: parameter.number(150, 'Distance between two samples along a ray of the sun.', {
      minimum: 1,
      maximum: 5000,
      unit: 'm',
    }),
    samples: parameter.integer(32, 'Most samples in each of the four parts of the layer.', {
      minimum: 1,
      maximum: 256,
    }),
    rate: parameter.number(8, 'How often the map is made; readers blend in between.', {
      minimum: 0.1,
      maximum: 120,
      unit: 'Hz',
    }),
    parts: parameter.integer(6, 'Frames over which the work of one map is spread.', {
      minimum: 1,
      maximum: 32,
    }),
  },
  build: ({ size, range, step, samples, rate, parts }) => [
    texture('cloud.shadow', {
      description: 'Clouds between the sun and four heights. A place always has the same texel.',
      format: 'rgba16float',
      size: extent.fixed(size, size),
      meaning:
        'optical depth from the sun to 3/4, 1/2, 1/4 and 0 of the height of the layer, over the place where a ray of the sun meets its lower side',
    }),
    texture('cloud.shadowShare', {
      description: 'What the depths of cloud.shadow leave of the light. Edges are smooth in it.',
      format: 'rgba16float',
      size: extent.fixed(size, size),
      meaning: 'share of the sun at 3/4, 1/2, 1/4 and 0 of the height of the layer',
    }),
    texture('cloud.sunlit', {
      description: 'Mean light under the clouds.',
      format: 'r16float',
      size: extent.fixed(1, 1),
      meaning: 'share of the sun, straight and scattered, that passes the clouds',
    }),
    cycle('cloud.shadow', { update: update.frequency(rate), parts, interpolate: true }),
    module('cloud.shadowMap', {
      description: 'Places of the map of the shadows.',
      uses: ['cloud.layer', 'sun.light'],
      uniforms: { cloud_shadow_range: f32(range, 'm') },
      code: wgsl`
        /** Way over the ground per metre of height along a ray of the sun. Rays close to the horizon
         * would cross the whole map. */
        fn cloud_shadow_slope() -> vec2f {
          return sun_toward().xz / max(sun_toward().y, 0.05);
        }
      `,
    }),
    pass.image('cloud.shadow', {
      cycle: 'cloud.shadow',
      writes: [write('cloud.shadow', { as: 'depths' }), write('cloud.shadowShare', { as: 'share' })],
      program: {
        uses: ['cloud.shadowMap', 'cloud.density', 'cloud.layer'],
        code: wgsl`
          fn kernel(id: vec3u) -> Out {
            let camera = vec2f(view.cell.xz) * 1024.0 + view.origin.xz;
            let first = (vec2f(id.xy) + 0.5) / ${size}.0 * u.cloud_shadow_range;
            let at = first + u.cloud_shadow_range * round((camera - first) / u.cloud_shadow_range);
            let slope = cloud_shadow_slope();
            let thick = u.cloud_top - u.cloud_bottom;
            let length_ = thick * sqrt(1.0 + dot(slope, slope));
            // A low sun looks far through the layer. Fewer samples than this show as bands.
            let count = clamp(i32(ceil(length_ / ${step.toFixed(1)} / 4.0)), 4, ${samples});
            let way = length_ / f32(4 * count);
            var depths = vec4f(0.0);
            var sum = 0.0;
            for (var i = 0; i < 4 * count; i++) {
              let height = thick * (1.0 - (f32(i) + 0.5) / f32(4 * count));
              let place = at + slope * height;
              sum += cloud_density(vec3f(place.x, u.cloud_bottom + height, place.y),
                max(way, u.cloud_shadow_range / ${size}.0));
              if (i % count == count - 1) { depths[i / count] = sum * way * u.cloud_extinction; }
            }
            return Out(min(depths, vec4f(60000.0)), exp(-depths));
          }
        `,
      },
    }),
    pass.image('cloud.sunlit', {
      cycle: 'cloud.shadow',
      reads: [read('cloud.shadow', { as: 'depths' })],
      writes: [write('cloud.sunlit', { as: 'share' })],
      program: {
        uses: ['cloud.light'],
        code: wgsl`
          fn kernel(id: vec3u) -> Out {
            var sum = 0.0;
            for (var i = 0; i < 1024; i++) {
              let at = vec2i(i % 32, i / 32) * ${size / 32} + ${size / 64};
              sum += cloud_diffuse(textureLoad(depths, at, 0).a);
            }
            return Out(vec4f(sum / 1024.0));
          }
        `,
      },
    }),
    module('cloud.shadowDepth', {
      description: 'Optical depth between the sun and a place, from the map.',
      fills: 'cloud.depth',
      uses: ['cloud.shadowMap', 'cloud.layer'],
      reads: [read('cloud.shadow', { as: 'cloud_shadow_map', blend: true })],
      samplers: { cloud_shadow_tiled: sampler({ address: 'repeat' }) },
      code: wgsl`
        fn cloud_depth(p: vec3f) -> f32 {
          let height = p.y - u.cloud_bottom;
          let part = 4.0 * (1.0 - height / (u.cloud_top - u.cloud_bottom));
          if (part <= 0.0) { return 0.0; }
          let at = (p.xz - cloud_shadow_slope() * height) / u.cloud_shadow_range;
          let depths = mix(textureSampleLevel(cloud_shadow_map, cloud_shadow_tiled, at, 0.0),
            textureSampleLevel(cloud_shadow_map_next, cloud_shadow_tiled, at, 0.0),
            mix_cloud_shadow_map);
          let steps = depths - vec4f(0.0, depths.xyz);
          return dot(steps, saturate(vec4f(part) - vec4f(0.0, 1.0, 2.0, 3.0)));
        }
      `,
    }),
    module('cloud.shadowLight', {
      description: 'Light of the sun after the clouds.',
      fills: 'cloud.transmittance',
      uses: ['cloud.shadowMap', 'cloud.layer'],
      reads: [read('cloud.shadowShare', { as: 'cloud_share_map', blend: true })],
      samplers: { cloud_share_tiled: sampler({ address: 'repeat' }) },
      code: wgsl`
        /** B-spline over sixteen texels in four looks (Sigg and Hadwiger 2005). Blended depths would
         * go from no cloud to a thick one within a small part of a texel, so that edges show the
         * texels. */
        fn cloud_share_at(at: vec2f) -> vec4f {
          let place = at * ${size}.0 - 0.5;
          let base = floor(place) + 0.5;
          let f = place - floor(place);
          let w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
          let w1 = 2.0 / 3.0 - 0.5 * f * f * (2.0 - f);
          let w3 = f * f * f / 6.0;
          let near = w0 + w1;
          let low = (base - 1.0 + w1 / near) / ${size}.0;
          let high = (base + 1.0 + w3 / (1.0 - near)) / ${size}.0;
          var sum = vec4f(0.0);
          for (var i = 0; i < 4; i++) {
            let c = vec2f(vec2i(i & 1, i >> 1));
            let w = mix(near, 1.0 - near, c);
            let q = mix(low, high, c);
            sum += w.x * w.y * mix(textureSampleLevel(cloud_share_map, cloud_share_tiled, q, 0.0),
              textureSampleLevel(cloud_share_map_next, cloud_share_tiled, q, 0.0), mix_cloud_share_map);
          }
          return sum;
        }
        fn cloud_transmittance(p: vec3f) -> f32 {
          let place = cloud_place(p);
          let height = place.y - u.cloud_bottom;
          let part = 4.0 * (1.0 - height / (u.cloud_top - u.cloud_bottom));
          if (part <= 0.0) { return 1.0; }
          let shares = max(cloud_share_at(
            (place.xz - cloud_shadow_slope() * height) / u.cloud_shadow_range), vec4f(1e-7));
          if (part >= 4.0) { return shares.a; }
          // Depth grows evenly between two of the heights, so shares multiply.
          let i = u32(part);
          let before = select(1.0, shares[max(i, 1u) - 1u], i > 0u);
          return before * pow(min(shares[i] / before, 1.0), fract(part));
        }
      `,
    }),
    module('cloud.sunlitShare', {
      description: 'Mean light under the clouds.',
      fills: 'sky.sunlit',
      reads: [read('cloud.sunlit', { as: 'cloud_sunlit_table', blend: true })],
      code: wgsl`
        fn sky_sunlit() -> f32 {
          return mix(textureLoad(cloud_sunlit_table, vec2u(0u), 0).r,
            textureLoad(cloud_sunlit_table_next, vec2u(0u), 0).r, mix_cloud_sunlit_table);
        }
      `,
    }),
    debugView('cloud.shadow', {
      description: 'Light of the sun under the clouds.',
      resource: 'cloud.shadow',
      show: 'vec3f(exp(-value.a))',
    }),
    lever('cloud.shadows.rate', {
      description: 'How often per second the shadows are made.',
      controls: { kind: 'rate', cycle: 'cloud.shadow' },
      levels: [...new Set([rate / 4, rate / 2, rate])],
    }),
  ],
})
