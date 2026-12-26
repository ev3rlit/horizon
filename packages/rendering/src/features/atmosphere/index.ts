import {
  cycle,
  debugView,
  extent,
  f32,
  lever,
  lifetime,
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
import { airModule, lightScale, marchModule, tables, transmittanceModule } from './air'

export { skySlots } from './slots'
export { skyComposite } from './composite'

const perMetre = { minimum: 0, maximum: 1, unit: '1/m' } as const
const metres = { minimum: 1, maximum: 1e6, unit: 'm' } as const
const size = (n: readonly number[]) => `vec2f(${n.map((v) => v.toFixed(1)).join(', ')})`

/** The air of a planet from the ground to space, after Hillaire 2020. It fills `sky.clear`,
 * `sky.radiance`, `sky.ambient`, `sun.radiance` and `atmosphere.aerial`; the light of the sun in the
 * world then means the light above the air. The defaults are those of the earth (Bruneton 2017). It
 * needs `lightingSlots` and `skySlots`. */
export const atmosphere = defineFeature({
  id: 'atmosphere',
  category: 'sky',
  description: 'Sky, colour of the sun and haze over distance, computed from what the air is made of.',
  parameters: {
    thickness: parameter.number(1e5, 'Height at which the air ends.', metres),
    rayleigh: parameter.vector(
      [5.802e-6, 1.3558e-5, 3.31e-5],
      'Scattering of the gas at height 0 for red, green and blue.',
      perMetre,
    ),
    rayleighHeight: parameter.number(8000, 'Height over which the gas thins out by a factor e.', metres),
    mie: parameter.vector([3.996e-6, 3.996e-6, 3.996e-6], 'Scattering of dust at height 0.', perMetre),
    mieAbsorption: parameter.vector(
      [4.44e-7, 4.44e-7, 4.44e-7],
      'Absorption of dust at height 0.',
      perMetre,
    ),
    mieHeight: parameter.number(1200, 'Height over which the dust thins out by a factor e.', metres),
    mieForward: parameter.number(0.8, 'How far dust scatters forwards: the mean cosine g.', {
      minimum: -0.95,
      maximum: 0.95,
    }),
    absorption: parameter.vector(
      [6.5e-7, 1.881e-6, 8.5e-8],
      'Absorption in the middle of a layer such as ozone.',
      perMetre,
    ),
    absorptionHeight: parameter.number(25000, 'Middle of that layer.', metres),
    absorptionWidth: parameter.number(15000, 'Height over which that layer ends to both sides.', metres),
    ground: parameter.color([0.3, 0.3, 0.3], 'Share of light that the planet reflects.'),
    rate: parameter.number(8, 'How often the sky is made; readers blend in between.', {
      minimum: 0.1,
      maximum: 120,
      unit: 'Hz',
    }),
    parts: parameter.integer(4, 'Frames over which the work of one sky is spread.', {
      minimum: 1,
      maximum: 16,
    }),
    range: parameter.number(128000, 'Distance that haze is known for at the ground; more from above.', {
      minimum: 100,
      maximum: 1e6,
      unit: 'm',
    }),
    ambientHeight: parameter.number(2000, 'Height for which the ambient light of clouds is made.', {
      minimum: 0,
      maximum: 1e5,
      unit: 'm',
    }),
  },
  build: ({ rate, parts, range, ambientHeight, ...air }) => [
    airModule(air),
    transmittanceModule,
    marchModule,
    // -------------------------------------------------------------- what depends on the air alone
    texture('atmosphere.transmittance', {
      description: 'Share of light that passes the air from a height to space.',
      format: 'rgba16float',
      size: extent.fixed(...tables.transmittance),
      lifetime: lifetime.persistent(),
      meaning: 'transmittance over distance to the edge of the air and height',
    }),
    texture('atmosphere.scattering', {
      description: 'Light from two or more scatterings.',
      format: 'rgba16float',
      size: extent.fixed(...tables.scattering),
      lifetime: lifetime.persistent(),
      meaning: 'mean luminance per lux over cosine of the sun and height, 1/sr',
    }),
    cycle('atmosphere.air', { update: update.once() }),
    pass.image('atmosphere.transmittance', {
      cycle: 'atmosphere.air',
      writes: [write('atmosphere.transmittance', { as: 'share' })],
      program: {
        uses: ['atmosphere.air'],
        code: wgsl`
          fn kernel(id: vec3u) -> Out {
            let at = vec2f(id.xy) / (${size(tables.transmittance)} - 1.0);
            let widest = sqrt(u.air_thickness * (2.0 * u.planet_radius + u.air_thickness));
            let rho = widest * at.y;
            let height = rho * rho / (u.planet_radius + sqrt(u.planet_radius * u.planet_radius + rho * rho));
            let least = u.air_thickness - height;
            let d = max(least + at.x * (rho + widest - least), 1e-3);
            let r = u.planet_radius + height;
            let cosine = clamp(((widest - rho) * (widest + rho) - d * d) / (2.0 * r * d), -1.0, 1.0);
            // The trapezoid rule has to follow the dust, which ends within a few percent of the way.
            const steps = 160;
            var depth = vec3f(0.0);
            var near = 0.0;
            var before = air_at(height).extinction;
            for (var i = 1; i <= steps; i++) {
              let x = f32(i) / f32(steps);
              let far = d * x * x;
              let change = far * (2.0 * r * cosine + far);
              let here = air_at(height + change / (r + sqrt(r * r + change))).extinction;
              depth += (here + before) * (0.5 * (far - near));
              before = here;
              near = far;
            }
            return Out(vec4f(exp(-depth), 1.0));
          }
        `,
      },
    }),
    pass.image('atmosphere.scattering', {
      cycle: 'atmosphere.air',
      writes: [write('atmosphere.scattering', { as: 'light' })],
      program: {
        uses: ['atmosphere.air', 'atmosphere.transmittance'],
        code: wgsl`
          fn kernel(id: vec3u) -> Out {
            let at = vec2f(id.xy) / (${size(tables.scattering)} - 1.0);
            let cosine = at.x * 2.0 - 1.0;
            let height = clamp(at.y * u.air_thickness, 1.0, u.air_thickness - 1.0);
            let sun = vec3f(sqrt(max(1.0 - cosine * cosine, 0.0)), cosine, 0.0);
            const even = 1.0 / (4.0 * 3.14159265);
            const steps = 32;
            var second = vec3f(0.0);
            var again = vec3f(0.0);
            for (var k = 0; k < 128; k++) {
              // Directions on a spiral cover the sphere evenly.
              let y = 1.0 - (f32(k) + 0.5) / 64.0;
              let turn = 2.39996323 * f32(k);
              let direction = vec3f(sqrt(1.0 - y * y) * vec2f(cos(turn), sin(turn)), y).xzy;
              let path = air_path(height, direction.y);
              var through = vec3f(1.0);
              var near = 0.0;
              for (var i = 0; i < steps; i++) {
                let x = f32(i + 1) / f32(steps);
                let far = x * x * path.to;
                let there = air_along(height, direction, sun, mix(near, far, 0.5));
                let air = air_at(there.x);
                let scattered = air.rayleigh + air.mie;
                let left = exp(-air.extinction * (far - near));
                let share = through * scattered * (1.0 - left) / max(air.extinction, vec3f(1e-12));
                second += share * air_sun(there.x, there.y) * even;
                again += share;
                through *= left;
                near = far;
              }
              if (path.ground) {
                let there = air_along(height, direction, sun, path.to);
                second += through * u.air_ground * air_sun(0.0, there.y)
                  * (max(there.y, 0.0) / 3.14159265);
              }
            }
            // The light of all further scatterings is a geometric series.
            return Out(vec4f(second / 128.0 / (1.0 - again / 128.0), 1.0));
          }
        `,
      },
    }),
    // -------------------------------------------------------------- what the sun changes
    texture('atmosphere.view', {
      description: 'The clear sky around the camera.',
      format: 'rgba16float',
      size: extent.fixed(...tables.view),
      meaning: `luminance per lux times ${lightScale} over angle to the sun and to the horizon`,
    }),
    texture('atmosphere.ambient', {
      description: 'Mean light of the sky and of the ground.',
      format: 'rgba16float',
      size: extent.fixed(2, 1),
      meaning: `mean luminance per lux times ${lightScale}: upper half, lower half`,
    }),
    cycle('atmosphere.sky', { update: update.frequency(rate), parts, interpolate: true }),
    pass.image('atmosphere.view', {
      cycle: 'atmosphere.sky',
      writes: [write('atmosphere.view', { as: 'light' })],
      program: {
        uses: ['atmosphere.march', 'atmosphere.viewMap', 'sky.sunlit'],
        code: wgsl`
          fn kernel(id: vec3u) -> Out {
            let direction = air_view_direction(vec2f(id.xy) / (${size(tables.view)} - 1.0));
            let light = air_view(planet_eye(), direction, 48, sky_sunlit());
            return Out(vec4f(light * ${lightScale}.0, 1.0));
          }
        `,
      },
    }),
    pass.image('atmosphere.ambient', {
      cycle: 'atmosphere.sky',
      writes: [write('atmosphere.ambient', { as: 'light' })],
      uniforms: { ambient_height: f32(ambientHeight, 'm') },
      program: {
        uses: ['atmosphere.march', 'sky.sunlit'],
        code: wgsl`
          fn kernel(id: vec3u) -> Out {
            var sum = vec3f(0.0);
            let side = 1.0 - 2.0 * f32(id.x);
            for (var i = 0; i < 64; i++) {
              let y = (f32(i) + 0.5) / 64.0;
              let turn = 2.39996323 * f32(i);
              let direction = vec3f(sqrt(1.0 - y * y) * vec2f(cos(turn), sin(turn)), y * side).xzy;
              sum += air_view(u.ambient_height, direction, 16, sky_sunlit());
            }
            return Out(vec4f(sum * ${(lightScale / 64).toFixed(1)}, 1.0));
          }
        `,
      },
    }),
    module('atmosphere.viewMap', {
      description: 'Places of the table of the sky. Its rows crowd at the horizon (Hillaire 2020).',
      uses: ['sky.planet', 'sun.light'],
      code: wgsl`
        fn air_view_direction(at: vec2f) -> vec3f {
          let horizon = acos(planet_horizon(planet_eye()));
          let y = 1.0 - abs(2.0 * at.y - 1.0);
          let above = 1.0 - (1.0 - y) * (1.0 - y);
          let below = (1.0 - y) * (1.0 - y);
          // The middle belongs to the sky, so that the ground begins just below it.
          let angle = select(horizon + (3.14159265 - horizon) * max(below, 1e-6), horizon * above,
            at.y < 0.5);
          let across = 1.0 - 2.0 * at.x * at.x;
          let level = sun_toward().xz;
          let toward = select(vec2f(1.0, 0.0), normalize(level), dot(level, level) > 1e-12);
          let away = vec2f(-toward.y, toward.x);
          let turned = toward * across + away * sqrt(max(1.0 - across * across, 0.0));
          return vec3f(turned * sin(angle), cos(angle)).xzy;
        }
        fn air_view_place(direction: vec3f) -> vec2f {
          let horizon = acos(planet_horizon(planet_eye()));
          let angle = acos(clamp(direction.y, -1.0, 1.0));
          let above = 0.5 - 0.5 * sqrt(max(1.0 - angle / horizon, 0.0));
          let below = 0.5 + 0.5 * sqrt(saturate((angle - horizon) / (3.14159265 - horizon)));
          let level = sun_toward().xz;
          let size = length(level) * length(direction.xz);
          let across = select(0.0, dot(level, direction.xz) / size, size > 1e-9);
          let at = vec2f(sqrt(saturate(0.5 - 0.5 * across)), select(above, below, angle > horizon));
          let texels = ${size(tables.view)};
          return (at * (texels - 1.0) + 0.5) / texels;
        }
      `,
    }),
    module('atmosphere.clear', {
      description: 'The clear sky.',
      fills: 'sky.clear',
      uses: ['atmosphere.viewMap'],
      reads: [read('atmosphere.view', { as: 'air_view_table', blend: true })],
      samplers: { air_view_smooth: sampler() },
      code: wgsl`
        fn sky_clear(direction: vec3f) -> vec3f {
          let at = air_view_place(direction);
          let light = mix(textureSampleLevel(air_view_table, air_view_smooth, at, 0.0).rgb,
            textureSampleLevel(air_view_table_next, air_view_smooth, at, 0.0).rgb, mix_air_view_table);
          return light * sun_unattenuated() / ${lightScale}.0;
        }
      `,
    }),
    module('atmosphere.ambientLight', {
      description: 'Mean light of the sky and of the ground.',
      fills: 'sky.ambient',
      uses: ['sun.light'],
      reads: [read('atmosphere.ambient', { as: 'air_ambient_table', blend: true })],
      code: wgsl`
        fn sky_ambient(up: f32) -> vec3f {
          let at = vec2u(select(1u, 0u, up > 0.0), 0u);
          return mix(textureLoad(air_ambient_table, at, 0).rgb,
            textureLoad(air_ambient_table_next, at, 0).rgb, mix_air_ambient_table)
            * sun_unattenuated() / ${lightScale}.0;
        }
      `,
    }),
    module('atmosphere.radiance', {
      description: 'The clear sky and the clouds in front of it.',
      fills: 'sky.radiance',
      uses: ['sky.clear', 'sky.clouds'],
      code: wgsl`
        fn sky_radiance(direction: vec3f, roughness: f32) -> vec3f {
          let clouds = sky_clouds(direction);
          return clouds.rgb + sky_clear(direction) * clouds.a;
        }
      `,
    }),
    module('atmosphere.sun', {
      description: 'Light of the sun after the air.',
      fills: 'sun.radiance',
      uses: ['atmosphere.transmittance', 'sun.light', 'sky.planet'],
      code: wgsl`
        fn sun_radiance(p: vec3f) -> vec3f {
          let up = normalize(planet_from_centre(p));
          return sun_unattenuated() * air_sun(planet_height(p), dot(up, sun_toward()));
        }
      `,
    }),
    // -------------------------------------------------------------- what the camera changes
    texture('atmosphere.aerial', {
      description: 'Air between the camera and what it sees.',
      format: 'rgba16float',
      shape: '3d',
      size: extent.fixed(...tables.aerial),
      meaning: `rgb luminance per lux times ${lightScale}, a transmittance, over the root of distance`,
    }),
    module('atmosphere.aerialMap', {
      description: 'Distances of the slices of the table of the air.',
      uses: ['atmosphere.air'],
      uniforms: { aerial_range: f32(range, 'm') },
      code: wgsl`
        /** Way through air that the table covers: at least to the horizon. */
        fn aerial_reach() -> f32 {
          let h = min(planet_eye(), u.air_thickness);
          return max(u.aerial_range, 1.05 * sqrt(h * (2.0 * u.planet_radius + h)));
        }
        /** Distance at which the air begins. */
        fn aerial_start(direction: vec3f) -> f32 {
          if (planet_eye() <= u.air_thickness) { return 0.0; }
          let top = planet_cross(planet_eye(), direction.y, u.air_thickness);
          return select(0.0, top.x, top.x > 0.0);
        }
      `,
    }),
    pass.image('atmosphere.aerial', {
      description: 'Adds up the air slice by slice.',
      writes: [write('atmosphere.aerial', { as: 'light' })],
      program: {
        uses: [
          ...['atmosphere.march', 'atmosphere.aerialMap'],
          ...['frame.position', 'cloud.transmittance'],
        ],
        code: wgsl`
          fn kernel(id: vec3u) -> Out {
            let direction = frame_ray((vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy));
            let start = aerial_start(direction);
            let phases = air_phases(direction);
            var sum = AirLight(vec3f(0.0), vec3f(1.0));
            var near = 0.0;
            // Two steps per slice.
            let last = 2.0 * f32(id.z) + 1.0;
            for (var i = 1.0; i <= last; i += 1.0) {
              let w = i / f32(2u * u.target_size.z);
              let far = w * w * aerial_reach();
              let t = start + mix(near, far, 0.5);
              let there = air_along(planet_eye(), direction, sun_toward(), t);
              let visible = cloud_transmittance(direction * t);
              sum = air_step(sum, there.x, there.y, phases, far - near, visible);
              near = far;
            }
            return Out(vec4f(sum.light * ${lightScale}.0, dot(sum.through, vec3f(1.0 / 3.0))));
          }
        `,
      },
    }),
    module('atmosphere.haze', {
      description: 'Air between the camera and a distance along a pixel.',
      fills: 'atmosphere.aerial',
      uses: ['atmosphere.aerialMap', 'frame.position', 'sun.light'],
      reads: [read('atmosphere.aerial', { as: 'air_aerial_table' })],
      samplers: { air_aerial_smooth: sampler() },
      code: wgsl`
        fn atmosphere_aerial(uv: vec2f, distance: f32) -> vec4f {
          let way = max(distance - aerial_start(frame_ray(uv)), 0.0);
          let w = sqrt(saturate(way / aerial_reach()));
          let air = textureSampleLevel(air_aerial_table, air_aerial_smooth, vec3f(uv, w), 0.0);
          // Nearer than the middle of the first slice there is nothing to blend with but clear air.
          let near = saturate(way / aerial_reach() * ${(4 * tables.aerial[2] ** 2).toFixed(1)});
          return vec4f(air.rgb * sun_unattenuated() * (near / ${lightScale}.0),
            1.0 - (1.0 - air.a) * near);
        }
      `,
    }),
    module('atmosphere.way', {
      description: 'Air along any direction. It costs a few steps where the table needs a look.',
      fills: 'sky.air',
      uses: ['atmosphere.march', 'atmosphere.aerialMap', 'sun.light'],
      code: wgsl`
        fn sky_air(direction: vec3f, distance: f32) -> vec4f {
          let start = aerial_start(direction);
          if (distance <= start) { return vec4f(0.0, 0.0, 0.0, 1.0); }
          let air = air_march(planet_eye(), direction, start, distance, 6, 1.5);
          return vec4f(air.light * sun_unattenuated(), dot(air.through, vec3f(1.0 / 3.0)));
        }
      `,
    }),
    // -------------------------------------------------------------- looking at it
    debugView('atmosphere.view', {
      description: 'The table of the clear sky, sunny 16.',
      resource: 'atmosphere.view',
      show: 'pow(saturate(value.rgb * 0.25), vec3f(1.0 / 2.2))',
    }),
    debugView('atmosphere.aerial', {
      description: 'Light of the air up to the middle of the range.',
      resource: 'atmosphere.aerial',
      layer: tables.aerial[2] / 2,
      show: 'pow(saturate(value.rgb * 0.25), vec3f(1.0 / 2.2))',
    }),
    lever('atmosphere.rate', {
      description: 'How often per second the sky is made.',
      controls: { kind: 'rate', cycle: 'atmosphere.sky' },
      levels: [...new Set([rate / 4, rate / 2, rate])],
    }),
  ],
})
