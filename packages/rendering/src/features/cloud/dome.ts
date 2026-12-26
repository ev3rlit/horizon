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

/** Keeps the clouds of all directions in a small picture and fills `sky.clouds` with it. Surfaces are
 * lit by them and reflect them, and with `skyBackground` it is the cheap way to show clouds that are
 * far away. */
export const cloudDome = defineFeature({
  id: 'cloud.dome',
  category: 'sky',
  description: 'The clouds around the camera, for reflections, light of the sky and small devices.',
  parameters: {
    size: parameter.choice(
      256,
      [128, 256, 512, 1024],
      'Width of the picture; half of it is its height.',
      {
        unit: 'texel',
      },
    ),
    step: parameter.number(150, 'Length of a step at the camera.', {
      minimum: 1,
      maximum: 5000,
      unit: 'm',
    }),
    growth: parameter.number(0.05, 'By how much of itself each step is longer than the last.', {
      minimum: 0.0001,
      maximum: 0.5,
    }),
    steps: parameter.integer(64, 'Most steps of a ray.', { minimum: 4, maximum: 512 }),
    range: parameter.number(120000, 'Distance beyond which there are no clouds.', {
      minimum: 1000,
      maximum: 5e6,
      unit: 'm',
    }),
    rate: parameter.number(8, 'How often it is made; readers blend in between.', {
      minimum: 0.1,
      maximum: 120,
      unit: 'Hz',
    }),
    parts: parameter.integer(7, 'Frames over which the work of one picture is spread.', {
      minimum: 1,
      maximum: 32,
    }),
  },
  build: ({ size, step, growth, steps, range, rate, parts }) => [
    texture('cloud.dome', {
      description: 'Clouds around the camera. Rows crowd at the horizon.',
      format: 'rgba16float',
      size: extent.fixed(size, size / 2),
      meaning: 'rgb light, cd/m^2, a share of the sky that shows through',
    }),
    cycle('cloud.dome', { update: update.frequency(rate), parts, interpolate: true }),
    module('cloud.domeMap', {
      description: 'Directions of the texels of the picture around the camera.',
      code: wgsl`
        fn cloud_dome_direction(at: vec2f) -> vec3f {
          let turn = at.x * 6.28318531;
          let y = 2.0 * at.y - 1.0;
          let angle = 1.57079633 * y * abs(y);
          return vec3f(vec2f(cos(turn), sin(turn)) * cos(angle), -sin(angle)).xzy;
        }
        fn cloud_dome_place(direction: vec3f) -> vec2f {
          let level = length(direction.xz);
          let turn = select(0.0, atan2(direction.z, direction.x), level > 1e-9);
          let y = -atan2(direction.y, level) / 1.57079633;
          // The sides wrap around, top and bottom must not.
          return vec2f(turn / 6.28318531,
            clamp(0.5 + 0.5 * sign(y) * sqrt(abs(y)), ${(1 / size).toFixed(6)}, ${(1 - 1 / size).toFixed(6)}));
        }
      `,
    }),
    pass.image('cloud.dome', {
      cycle: 'cloud.dome',
      writes: [write('cloud.dome', { as: 'light' })],
      uniforms: { dome_range: f32(range, 'm'), dome_step: f32(step, 'm'), dome_growth: f32(growth) },
      program: {
        uses: ['cloud.march', 'cloud.domeMap', 'sky.air'],
        code: wgsl`
          fn kernel(id: vec3u) -> Out {
            let ray = cloud_dome_direction((vec2f(id.xy) + 0.5) / vec2f(${size}.0, ${size / 2}.0));
            let seen = cloud_march(ray, u.dome_range, 0.5, u.dome_step, u.dome_growth, ${steps},
              ${(Math.PI / size).toFixed(6)});
            if (seen.through >= 1.0) { return Out(vec4f(0.0, 0.0, 0.0, 1.0)); }
            let air = sky_air(ray, seen.distance);
            let light = seen.light * air.a + air.rgb * (1.0 - seen.through);
            return Out(vec4f(min(light, vec3f(65000.0)), seen.through));
          }
        `,
      },
    }),
    module('cloud.domeLight', {
      description: 'Clouds along a direction, from the picture around the camera.',
      fills: 'sky.clouds',
      uses: ['cloud.domeMap'],
      reads: [read('cloud.dome', { as: 'cloud_dome_table', blend: true })],
      samplers: { cloud_dome_around: sampler({ address: 'repeat' }) },
      code: wgsl`
        fn sky_clouds(direction: vec3f) -> vec4f {
          let at = cloud_dome_place(direction);
          return mix(textureSampleLevel(cloud_dome_table, cloud_dome_around, at, 0.0),
            textureSampleLevel(cloud_dome_table_next, cloud_dome_around, at, 0.0),
            mix_cloud_dome_table);
        }
      `,
    }),
    debugView('cloud.dome', {
      description: 'The clouds around the camera, sunny 16.',
      resource: 'cloud.dome',
      show: 'pow(saturate(value.rgb / 40000.0), vec3f(1.0 / 2.2))',
    }),
    lever('cloud.dome.rate', {
      description: 'How often per second the clouds around the camera are made.',
      controls: { kind: 'rate', cycle: 'cloud.dome' },
      levels: [...new Set([rate / 4, rate / 2, rate])],
    }),
  ],
})
