import { f32, module, slot, vec3f, wgsl } from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'

/** Fills `volume.medium` with drops that thin out exponentially above the ground. The ground is
 * `terrain.height`, so it needs `terrainSlots`. `fog.amount` says where there is more or less of it;
 * `declareField` can fill it. */
export const groundFog = defineFeature({
  id: 'fog.ground',
  category: 'sky',
  description: 'Drops in the air that follow the ground.',
  parameters: {
    extinction: parameter.number(0.02, 'Light that one metre at the ground takes away.', {
      minimum: 0,
      maximum: 10,
      unit: '1/m',
    }),
    albedo: parameter.color([1, 1, 1], 'Share of it that is scattered and not absorbed.'),
    depth: parameter.number(10, 'Height above the ground over which the full density stays.', {
      minimum: 0,
      maximum: 10000,
      unit: 'm',
    }),
    falloff: parameter.number(8, 'Height above that over which the density falls to 1/e.', {
      minimum: 0.01,
      maximum: 100000,
      unit: 'm',
    }),
    base: parameter.number(
      0,
      'Height in the world that stands for the ground where it is lower or unknown, such as the level of a lake.',
      { minimum: -100000, maximum: 100000, unit: 'm' },
    ),
    follow: parameter.number(
      1,
      'How far it follows the ground: 1 covers hills like valleys, 0 lies level and leaves hills free.',
      { minimum: 0, maximum: 1 },
    ),
  },
  build: ({ extinction, albedo, depth, falloff, base, follow }) => [
    slot('fog.amount', {
      description: 'Share of the density of the fog at a place, 0 or more.',
      signature: 'fn fog_amount(p: vec3f) -> f32',
      fallback: 'return 1.0;',
      space: 'world',
    }),
    module('fog.ground', {
      description: 'Drops in the air that follow the ground.',
      fills: 'volume.medium',
      uses: ['fog.amount', 'terrain.height'],
      uniforms: {
        fog_extinction: f32(extinction, '1/m'),
        fog_albedo: vec3f(albedo),
        fog_depth: f32(depth, 'm'),
        fog_falloff: f32(falloff, 'm'),
        fog_base: f32(base, 'm'),
        fog_follow: f32(follow),
      },
      code: wgsl`
        fn volume_medium(p: vec3f) -> vec4f {
          let base = u.fog_base - f32(view.cell.y) * 1024.0 - view.origin.y;
          let ground = mix(base, max(terrain_height(p.xz), base), u.fog_follow);
          let above = max(p.y - ground - u.fog_depth, 0.0) / u.fog_falloff;
          // Below 1/3000 of the density nothing can be seen.
          if (above > 8.0) { return vec4f(0.0); }
          let extinction = u.fog_extinction * exp(-above) * max(fog_amount(p), 0.0);
          return vec4f(u.fog_albedo * extinction, extinction);
        }
      `,
    }),
    module('fog.tail', {
      description:
        'Only flat layers have a known global ceiling. Compare with exactly the medium formula.',
      fills: 'volume.emptyTail',
      uses: ['fog.ground'],
      code: wgsl`
        fn volume_empty_tail(p: vec3f, ray: vec3f) -> bool {
          if (u.fog_extinction == 0.0) { return true; }
          if (u.fog_follow != 0.0 || ray.y <= 0.0) { return false; }
          let base = u.fog_base - f32(view.cell.y) * 1024.0 - view.origin.y;
          return max(p.y - base - u.fog_depth, 0.0) / u.fog_falloff > 8.0;
        }
      `,
    }),
  ],
})
