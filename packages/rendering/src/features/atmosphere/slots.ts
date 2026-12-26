import { f32, module, slot, wgsl } from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'

/** What atmosphere, clouds and the passes that show them need to know about each other: the shape
 * of the planet, the sky behind the clouds, and the clouds in front of it. It needs
 * `lightingSlots`. */
export const skySlots = defineFeature({
  id: 'sky.slots',
  category: 'sky',
  description: 'Where atmosphere, clouds and the passes that show the sky meet.',
  parameters: {
    radius: parameter.number(6.36e6, 'Distance from the centre of the planet to height 0.', {
      minimum: 1000,
      maximum: 1e9,
      unit: 'm',
    }),
  },
  build: ({ radius }) => [
    module('sky.planet', {
      description:
        'The planet as a sphere below the camera. Heights are measured from y = 0 at the camera and follow the curve of the planet away from it.',
      uniforms: { planet_radius: f32(radius, 'm') },
      code: wgsl`
        /** Height of the camera, m. The air has no light to offer below the ground. */
        fn planet_eye() -> f32 {
          return max(f32(view.cell.y) * 1024.0 + view.origin.y, 1.0);
        }
        /** Way from the centre of the planet to a point relative to the camera. */
        fn planet_from_centre(p: vec3f) -> vec3f {
          return vec3f(p.x, p.y + u.planet_radius + planet_eye(), p.z);
        }
        /** Height of a point relative to the camera, m. The difference of two radii would lose half a
         * metre in 32 bits. */
        fn planet_height(p: vec3f) -> f32 {
          let up = u.planet_radius + planet_eye() + p.y;
          let aside = dot(p.xz, p.xz);
          return planet_eye() + p.y + aside / (up + sqrt(up * up + aside));
        }
        /** Distances at which a ray from a height, with a cosine to the vertical, crosses the sphere
         * at another height. Both are -1 when it misses. */
        fn planet_cross(from_height: f32, cosine: f32, height: f32) -> vec2f {
          let b = (u.planet_radius + from_height) * cosine;
          let c = (from_height - height) * (2.0 * u.planet_radius + from_height + height);
          let d = b * b - c;
          if (d < 0.0) { return vec2f(-1.0); }
          // The root of larger size is exact, and their product is c.
          let q = -(b + select(-1.0, 1.0, b >= 0.0) * sqrt(d));
          let other = select(c / q, 0.0, q == 0.0);
          return vec2f(min(q, other), max(q, other));
        }
        /** Cosine to the vertical of the horizon, seen from a height. */
        fn planet_horizon(height: f32) -> f32 {
          return -sqrt(height * (2.0 * u.planet_radius + height)) / (u.planet_radius + height);
        }
      `,
    }),
    slot('sky.clear', {
      description:
        'Light of the sky behind all clouds from a direction, without the disc of the sun, as the camera sees it.',
      signature: 'fn sky_clear(direction: vec3f) -> vec3f',
      fallback: 'return sky_radiance(direction, 0.0);',
      uses: ['sky.radiance'],
      unit: 'cd/m^2',
      space: 'world',
    }),
    slot('sky.clouds', {
      description:
        'All clouds along a direction from the camera: rgb their light, cd/m^2; a the share of the sky that shows through.',
      signature: 'fn sky_clouds(direction: vec3f) -> vec4f',
      fallback: 'return vec4f(0.0, 0.0, 0.0, 1.0);',
      space: 'world',
    }),
    slot('sky.air', {
      description:
        'Air between the camera and a distance along any direction, also outside of the picture: rgb scattered light, cd/m^2; a transmittance.',
      signature: 'fn sky_air(direction: vec3f, distance: f32) -> vec4f',
      fallback: 'return vec4f(0.0, 0.0, 0.0, 1.0);',
      space: 'world',
    }),
    slot('sky.sunlit', {
      description:
        'Share of the light of the sun, straight and scattered, that the clouds let through to the ground around the camera on average.',
      signature: 'fn sky_sunlit() -> f32',
      fallback: 'return 1.0;',
      space: 'none',
    }),
    slot('sky.ambient', {
      description:
        'Mean luminance of the clear sky over the upper half (up = 1) or of the ground over the lower half (up = -1) of all directions, at the height of clouds.',
      signature: 'fn sky_ambient(up: f32) -> vec3f',
      fallback: wgsl`
        // Four directions 30 degrees above the horizon, where half of the solid angle is higher.
        var sum = sky_clear(vec3f(0.866, 0.5 * up, 0.0)) + sky_clear(vec3f(-0.866, 0.5 * up, 0.0));
        sum += sky_clear(vec3f(0.0, 0.5 * up, 0.866)) + sky_clear(vec3f(0.0, 0.5 * up, -0.866));
        return sum * 0.25;
      `,
      uses: ['sky.clear'],
      unit: 'cd/m^2',
      space: 'none',
    }),
  ],
})
