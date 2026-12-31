import { f32, input, module, slot, vec3f, wgsl } from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'

/** The functions through which light, shadow, sky and air reach a surface. A feature that makes one
 * of them fills its slot, and every pass that lights something calls it: deferred lighting, water,
 * particles and volumes. Positions are in the world, relative to the camera, in metres.
 *
 * What surfaces get from the sun at a point is
 * `sun_radiance(p) * cloud_transmittance(p) * sun_visibility(p, n)`, so a filler must not
 * include the factors of the others. */
export const lightingSlots = defineFeature({
  id: 'lighting.slots',
  category: 'lighting',
  description: 'Where features that make light, shadow, sky and air meet those that use them.',
  parameters: {
    sky: parameter.color([0, 0, 0], 'Even luminance of the sky while nothing fills it, cd/m^2.'),
  },
  build: ({ sky }) => [
    module('sun.light', {
      description: 'Direction towards the sun, and its light before anything attenuates it.',
      uniforms: {
        sun_direction: vec3f(input('sun.direction')),
        sun_illuminance: vec3f(input('sun.illuminance'), 'lx'),
        sun_angular_radius: f32(input('sun.angularRadius'), 'rad'),
      },
      code: wgsl`
        /** Unit vector towards the centre of the sun. */
        fn sun_toward() -> vec3f { return u.sun_direction; }
        /** On a surface that faces the sun, lx. */
        fn sun_unattenuated() -> vec3f { return u.sun_illuminance; }
        /** Sine of the angle between the centre and the edge of the disc. */
        fn sun_spread() -> f32 { return sin(u.sun_angular_radius); }
      `,
    }),
    module('sky.even', {
      description: 'A sky of one colour.',
      uniforms: { sky_even_luminance: vec3f(sky, 'cd/m^2') },
      code: 'fn sky_even() -> vec3f { return u.sky_even_luminance; }\n',
    }),

    slot('sun.radiance', {
      description:
        'Light of the sun at a point after the air, before clouds and shadows, on a surface that faces it.',
      signature: 'fn sun_radiance(p: vec3f) -> vec3f',
      fallback: 'return sun_unattenuated();',
      uses: ['sun.light'],
      unit: 'lx',
      space: 'world',
    }),
    slot('sun.visibility', {
      description: 'Share of the disc of the sun that no solid object hides from a point.',
      signature: 'fn sun_visibility(p: vec3f, n: vec3f) -> f32',
      fallback: 'return 1.0;',
      space: 'world',
    }),
    slot('light.visibility', {
      description:
        'Share of a local light that no solid object hides. `light` is its element in scene.lights.',
      signature: 'fn light_visibility(light: u32, p: vec3f, n: vec3f) -> f32',
      fallback: 'return 1.0;',
      space: 'world',
    }),
    slot('cloud.transmittance', {
      description: 'Share of the light of the sun that the clouds let through to a point.',
      signature: 'fn cloud_transmittance(p: vec3f) -> f32',
      fallback: 'return 1.0;',
      space: 'world',
    }),
    module('sun.incident', {
      description:
        'Direct illumination after air, cloud transmission and the local visibility of the sun, lx.',
      uses: ['sun.radiance', 'cloud.transmittance'],
      code: wgsl`
        fn sun_incident(p: vec3f, visible: f32) -> vec3f {
          return sun_radiance(p) * (visible * cloud_transmittance(p));
        }
      `,
    }),

    slot('sky.radiance', {
      description:
        'Light of the sky and its clouds from a direction, without the disc of the sun. A roughness of 0 asks for the exact value; with more, a filler may blur it as far as a surface of that perceptual roughness would.',
      signature: 'fn sky_radiance(direction: vec3f, roughness: f32) -> vec3f',
      fallback: 'return sky_even();',
      uses: ['sky.even'],
      unit: 'cd/m^2',
      space: 'world',
    }),
    slot('sky.irradiance', {
      description: 'Light of the whole sky on an unobstructed surface: the integral of L cos(theta).',
      signature: 'fn sky_irradiance(normal: vec3f) -> vec3f',
      fallback: 'return 3.14159265 * sky_radiance(normal, 1.0);',
      uses: ['sky.radiance'],
      unit: 'lx',
      space: 'world',
    }),
    slot('sky.reflection', {
      description:
        'The sky as a surface of a perceptual roughness reflects it from a direction. Cheap enough to ask several times per pixel once a feature captures the sky.',
      signature: 'fn sky_reflection(direction: vec3f, roughness: f32) -> vec3f',
      fallback: 'return sky_radiance(direction, roughness);',
      uses: ['sky.radiance'],
      unit: 'cd/m^2',
      space: 'world',
    }),
    slot('environment.probes', {
      description:
        'rgb reflections of captured surroundings, cd/m^2, times the share a in which they stand before the sky.',
      signature: 'fn environment_probes(p: vec3f, direction: vec3f, roughness: f32) -> vec4f',
      fallback: 'return vec4f(0.0);',
      space: 'world',
    }),
    slot('environment.radiance', {
      description:
        'What a surface at a point reflects from a direction when nothing better is known, blurred for the perceptual roughness.',
      signature: 'fn environment_radiance(p: vec3f, direction: vec3f, roughness: f32) -> vec3f',
      fallback: wgsl`
        let near = environment_probes(p, direction, roughness);
        if (near.a >= 1.0) { return near.rgb; }
        return near.rgb + sky_reflection(direction, roughness) * (1.0 - near.a);
      `,
      uses: ['environment.probes', 'sky.reflection'],
      unit: 'cd/m^2',
      space: 'world',
    }),
    slot('lighting.return', {
      description:
        'Current-eye diffuse return in cd/m². Alpha replaces obstructed directions at opaque receivers only.',
      signature: 'fn lighting_return(n: vec3f) -> vec4f',
      fallback: 'return vec4f(0.0);',
      space: 'world',
    }),
    slot('probe.irradiance', {
      description:
        'rgb diffuse light from the surroundings on a surface, lx; a the confidence in it from 0 to 1. The sky fills what is missing.',
      signature: 'fn probe_irradiance(p: vec3f, n: vec3f) -> vec4f',
      fallback: 'return vec4f(0.0);',
      space: 'world',
    }),

    slot('atmosphere.aerial', {
      description:
        'Air between the camera and a distance along a pixel: rgb scattered light, cd/m^2; a transmittance.',
      signature: 'fn atmosphere_aerial(uv: vec2f, distance: f32) -> vec4f',
      fallback: 'return vec4f(0.0, 0.0, 0.0, 1.0);',
      space: 'screen',
    }),
    slot('volume.emptyTail', {
      description: 'Proves all subsequent samples on this camera ray have zero density.',
      signature: 'fn volume_empty_tail(p: vec3f, ray: vec3f) -> bool',
      fallback: 'return false;',
      space: 'world',
    }),
    slot('volume.medium', {
      description: 'Fog, smoke and dust at a point: rgb scattering, a extinction, both 1/m.',
      signature: 'fn volume_medium(p: vec3f) -> vec4f',
      fallback: 'return vec4f(0.0);',
      unit: '1/m',
      space: 'world',
    }),
    slot('volume.integrated', {
      description:
        'Participating media between the camera and a distance along a pixel: rgb scattered light, cd/m^2; a transmittance.',
      signature: 'fn volume_integrated(uv: vec2f, distance: f32) -> vec4f',
      fallback: 'return vec4f(0.0, 0.0, 0.0, 1.0);',
      space: 'screen',
    }),
  ],
})
