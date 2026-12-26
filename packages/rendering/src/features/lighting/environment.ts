import {
  cycle,
  debugView,
  extent,
  f32,
  input,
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
import { sampling } from './brdf'
import { blurCode, cube, harmonics, projectCode, reduceCode } from './sphere'

const smooth = sampler({ filter: 'linear', mip: 'linear' })
/** Texels along an edge of the mip that the irradiance is summed over. */
const coarse = 8
/** Smallest mip of the blurred sky. */
const smallest = 4

/** Turns whatever fills `sky.radiance` into light for surfaces: the sky blurred for each roughness
 * (Karis 2013) and its irradiance as nine spherical harmonics (Ramamoorthi and Hanrahan 2001). It
 * fills `sky.reflection` and `sky.irradiance`, and it is made again only when the sun changes
 * or as often as `rate` says. */
export const imageBasedLighting = defineFeature({
  id: 'lighting.environment',
  category: 'lighting',
  description: 'Captures the sky and lights surfaces with it.',
  parameters: {
    size: parameter.choice(128, [64, 128, 256], 'Width of a cube face.', { unit: 'texel' }),
    samples: parameter.choice(64, [32, 64, 128, 256], 'Rays per texel of the blurred sky.'),
    rate: parameter.number(
      0,
      'Captures per second, blended in between. 0 captures only when the sun has changed.',
      { minimum: 0, maximum: 60, unit: 'Hz' },
    ),
  },
  build: ({ size, samples, rate }) => {
    const levels = Math.log2(size / smallest) + 1
    const chain = Math.log2(size / coarse)
    const blended = rate > 0
    const sky = {
      cycle: 'lighting.environment',
      uses: ['lighting.cube', 'lighting.sampling'],
    }
    const face = { size: extent.fixed(size, size), shape: 'cube', format: 'rgba16float' } as const
    return [
      cube,
      texture('lighting.sky', {
        ...face,
        description: 'The sky as it was captured, with averaged mips.',
        mips: chain + 1,
        meaning: 'luminance without the disc of the sun, cd/m^2',
      }),
      texture('lighting.skyBlurred', {
        ...face,
        description: 'The sky as surfaces of growing roughness reflect it.',
        mips: levels,
        meaning: `luminance, cd/m^2; mip = perceptual roughness * ${levels - 1}`,
      }),
      texture('lighting.skyHarmonics', {
        description: 'Irradiance of the sky.',
        format: 'rgba32float',
        size: extent.fixed(9, 1),
        meaning: 'coefficients of real spherical harmonics of bands 0 to 2, lx',
      }),
      cycle(sky.cycle, {
        update: blended ? update.frequency(rate) : update.onChange('sun.direction', 'sun.illuminance'),
        ...(blended && { interpolate: true as const }),
      }),
      pass.image('lighting.sky', {
        description: 'Captures the sky.',
        cycle: sky.cycle,
        writes: [write('lighting.sky', { as: 'light', mip: 0 })],
        program: {
          uses: ['lighting.cube', 'sky.radiance'],
          code: wgsl`
            fn kernel(id: vec3u) -> Out {
              let light = sky_radiance(cube_direction(id, ${size}.0), 0.0);
              return Out(vec4f(clamp(light, vec3f(0.0), vec3f(65000.0)), 1.0));
            }
          `,
        },
      }),
      ...range(1, chain + 1).map((mip) =>
        pass.image(`lighting.sky${mip}`, {
          cycle: sky.cycle,
          reads: [read('lighting.sky', { as: 'finer', mip: mip - 1 })],
          writes: [write('lighting.sky', { as: 'light', mip })],
          samplers: { smooth_: smooth },
          program: { uses: ['lighting.cube'], code: reduceCode },
        }),
      ),
      ...range(0, levels).map((mip) =>
        pass.image(`lighting.skyBlurred${mip}`, {
          cycle: sky.cycle,
          reads: [read('lighting.sky', { as: 'sharp' })],
          writes: [write('lighting.skyBlurred', { as: 'light', mip })],
          samplers: { smooth_: smooth },
          uniforms: { alpha: f32((mip / (levels - 1)) ** 2) },
          program: {
            uses: sky.uses,
            code: wgsl`
              ${blurCode({ samples, face: size, last: chain })}
              fn kernel(id: vec3u) -> Out {
                return Out(blurred(cube_direction(id, f32(u.target_size.x)), u.alpha));
              }
            `,
          },
        }),
      ),
      pass.image('lighting.skyHarmonics', {
        cycle: sky.cycle,
        reads: [read('lighting.sky', { as: 'sharp', mip: chain })],
        writes: [write('lighting.skyHarmonics', { as: 'coefficient' })],
        samplers: { smooth_: smooth },
        program: {
          uses: ['lighting.cube', 'lighting.harmonics'],
          code: wgsl`
            ${projectCode(coarse)}
            fn kernel(id: vec3u) -> Out {
              return Out(projected(id.x));
            }
          `,
        },
      }),
      sampling,
      harmonics,
      module('lighting.skyIrradiance', {
        description: 'Irradiance of the captured sky.',
        fills: 'sky.irradiance',
        uses: ['lighting.harmonics'],
        reads: [read('lighting.skyHarmonics', { as: 'sky_harmonics', ...(blended && { blend: true }) })],
        code: wgsl`
          fn sky_irradiance(normal: vec3f) -> vec3f {
            var sum = vec3f(0.0);
            for (var i = 0u; i < 9u; i++) {
              let at = vec2u(i, 0u);
              ${
                blended
                  ? 'let c = mix(textureLoad(sky_harmonics, at, 0), textureLoad(sky_harmonics_next, at, 0), mix_sky_harmonics).rgb;'
                  : 'let c = textureLoad(sky_harmonics, at, 0).rgb;'
              }
              sum += c * harmonic(i, normal);
            }
            return max(sum, vec3f(0.0));
          }
        `,
      }),
      module('lighting.skyReflection', {
        description: 'The captured sky, blurred for a roughness.',
        fills: 'sky.reflection',
        reads: [read('lighting.skyBlurred', { as: 'sky_blurred', ...(blended && { blend: true }) })],
        samplers: { sky_smooth: smooth },
        code: wgsl`
          fn sky_reflection(direction: vec3f, roughness: f32) -> vec3f {
            let level = saturate(roughness) * ${levels - 1}.0;
            let light = textureSampleLevel(sky_blurred, sky_smooth, direction, level).rgb;
            ${
              blended
                ? 'return mix(light, textureSampleLevel(sky_blurred_next, sky_smooth, direction, level).rgb, mix_sky_blurred);'
                : 'return light;'
            }
          }
        `,
      }),
      ...['sky', 'skyBlurred'].map((name) =>
        debugView(`lighting.${name}`, {
          description: `${name === 'sky' ? 'The captured sky' : 'The sky blurred for a roughness of 0.4'}, after exposure.`,
          resource: `lighting.${name}`,
          mip: name === 'sky' ? 0 : 2,
          show: 'pow(saturate(value.rgb * view.exposure), vec3f(1.0 / 2.2))',
        }),
      ),
    ]
  },
})

const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i)

/** Draws the sky where nothing else is, with the disc of the sun. It asks `sky.radiance`, so it
 * fits every sky. */
export const skyBackground = defineFeature({
  id: 'sky.background',
  category: 'sky',
  description: 'Shows the sky behind the scene.',
  parameters: {
    sun: parameter.boolean(true, 'Whether the disc of the sun is drawn.'),
  },
  build: ({ sun }) =>
    pass.image('sky.background', {
      reads: [read('scene.depth', { as: 'depth' })],
      writes: [
        write('scene.color', { as: 'color', stage: 'sky', mode: 'modify', blend: 'premultiplied' }),
      ],
      ...(sun && { uniforms: { sun_radius: f32(input('sun.angularRadius'), 'rad') } }),
      program: {
        uses: [
          ...['frame.position', 'sky.radiance'],
          ...(sun ? ['sun.light', 'sun.radiance', 'cloud.transmittance'] : []),
        ],
        code: wgsl`
          fn kernel(id: vec3u) -> Out {
            if (textureLoad(depth, vec2i(id.xy), 0) > 0.0) { return Out(vec4f(0.0)); }
            let ray = frame_ray((vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy));
            var light = sky_radiance(ray, 0.0);
            ${
              sun
                ? wgsl`
                    // The chord is exact for small angles, where the cosine runs out of digits.
                    let away = 2.0 * asin(min(0.5 * length(ray - sun_toward()), 1.0));
                    let part = saturate((u.sun_radius - away) / view.pixelAngle + 0.5);
                    if (part > 0.0) {
                      let disc = 3.14159265 * sun_spread() * sun_spread();
                      let far = ray * 1e5;
                      light += sun_radiance(far) * (cloud_transmittance(far) * part / max(disc, 1e-9));
                    }`
                : ''
            }
            return Out(vec4f(min(light, vec3f(65000.0)), 1.0));
          }
        `,
      },
    }),
})
