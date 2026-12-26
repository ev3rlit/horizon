import { f32, module, read, sampler, vec3f, wgsl } from '../../ir/build'
import type { Module } from '../../ir/types'

/** What the air of a planet is made of. Lengths are in m and coefficients in 1/m. */
export type Air = Readonly<{
  thickness: number
  rayleigh: readonly number[]
  rayleighHeight: number
  mie: readonly number[]
  mieAbsorption: readonly number[]
  mieHeight: number
  mieForward: number
  absorption: readonly number[]
  absorptionHeight: number
  absorptionWidth: number
  ground: readonly number[]
}>
/** Texels of the tables, as Hillaire 2020 chose them. */
export const tables = {
  transmittance: [256, 64],
  scattering: [32, 32],
  view: [256, 160],
  aerial: [32, 32, 32],
} as const
/** Light in the tables is per lux and times this, so that half floats hold day and deep dusk. */
export const lightScale = 16384

/** Shader code that says how much air there is at a height and what it does to light. */
export const airModule = (air: Air): Module =>
  module('atmosphere.air', {
    description: 'Scattering and absorption of the air.',
    uses: ['sky.planet', 'sun.light'],
    uniforms: {
      air_thickness: f32(air.thickness, 'm'),
      air_rayleigh: vec3f(air.rayleigh, '1/m'),
      air_rayleigh_height: f32(air.rayleighHeight, 'm'),
      air_mie: vec3f(air.mie, '1/m'),
      air_mie_absorption: vec3f(air.mieAbsorption, '1/m'),
      air_mie_height: f32(air.mieHeight, 'm'),
      air_mie_forward: f32(air.mieForward),
      air_absorption: vec3f(air.absorption, '1/m'),
      air_absorption_height: f32(air.absorptionHeight, 'm'),
      air_absorption_width: f32(air.absorptionWidth, 'm'),
      air_ground: vec3f(air.ground),
    },
    code: wgsl`
      struct Air {
        rayleigh: vec3f,
        mie: vec3f,
        extinction: vec3f,
      }
      fn air_at(height: f32) -> Air {
        let h = max(height, 0.0);
        let rayleigh = u.air_rayleigh * exp(-h / u.air_rayleigh_height);
        let haze = exp(-h / u.air_mie_height);
        let mie = u.air_mie * haze;
        // A layer that thins out evenly to both sides, as ozone nearly does.
        let layer = max(1.0 - abs(h - u.air_absorption_height) / u.air_absorption_width, 0.0);
        return Air(rayleigh, mie,
          rayleigh + mie + u.air_mie_absorption * haze + u.air_absorption * layer);
      }
      fn air_rayleigh_phase(cosine: f32) -> f32 {
        return 3.0 / (16.0 * 3.14159265) * (1.0 + cosine * cosine);
      }
      /** Cornette and Shanks 1992. */
      fn air_mie_phase(cosine: f32) -> f32 {
        let g = u.air_mie_forward;
        let k = 3.0 / (8.0 * 3.14159265) * (1.0 - g * g) / (2.0 + g * g);
        return k * (1.0 + cosine * cosine) / pow(max(1.0 + g * g - 2.0 * g * cosine, 1e-5), 1.5);
      }
      /** Distances at which a ray from a height enters and leaves the air, and whether it ends on the
       * ground. x > y when it misses the air. */
      struct AirPath { from_: f32, to: f32, ground: bool }
      fn air_path(height: f32, cosine: f32) -> AirPath {
        let top = planet_cross(height, cosine, u.air_thickness);
        let bottom = planet_cross(height, cosine, 0.0);
        let grounded = bottom.x > 0.0 || (height <= 0.0 && cosine < 0.0);
        if (height > u.air_thickness) {
          if (top.x < 0.0) { return AirPath(0.0, -1.0, false); }
          return AirPath(top.x, select(top.y, bottom.x, grounded), grounded);
        }
        return AirPath(0.0, select(top.y, max(bottom.x, 0.0), grounded), grounded);
      }
      /** Height along a ray and cosine of the sun to the vertical there. */
      fn air_along(height: f32, direction: vec3f, sun: vec3f, t: f32) -> vec2f {
        let r = u.planet_radius + height;
        let change = t * (2.0 * r * direction.y + t);
        let there = sqrt(r * r + change);
        return vec2f(height + change / (r + there),
          (r * sun.y + t * dot(direction, sun)) / there);
      }
    `,
  })

const smooth = sampler()
/** Shader code that reads how much light the air lets through. */
export const transmittanceModule = module('atmosphere.transmittance', {
  description: 'Share of light that passes the air from a height to space (Bruneton and Neyret 2008).',
  uses: ['atmosphere.air'],
  reads: [read('atmosphere.transmittance', { as: 'air_transmittance_table' })],
  samplers: { air_smooth: smooth },
  code: wgsl`
    fn air_transmittance(height: f32, cosine: f32) -> vec3f {
      let h = clamp(height, 0.0, u.air_thickness);
      let r = u.planet_radius + h;
      let widest = sqrt(u.air_thickness * (2.0 * u.planet_radius + u.air_thickness));
      let rho = sqrt(h * (2.0 * u.planet_radius + h));
      let up = (u.air_thickness - h) * (2.0 * u.planet_radius + u.air_thickness + h);
      let b = r * cosine;
      // Of the two forms of the root, the one without a difference of large numbers.
      let root = sqrt(b * b + up);
      let d = select(root - b, up / (b + root), b > 0.0);
      let least = u.air_thickness - h;
      let size = vec2f(${tables.transmittance.map((n) => n.toFixed(1)).join(', ')});
      let at = vec2f((d - least) / (rho + widest - least), rho / widest);
      return textureSampleLevel(air_transmittance_table, air_smooth,
        (saturate(at) * (size - 1.0) + 0.5) / size, 0.0).rgb;
    }
    /** Share of the light of the sun that arrives at a height, also while it sets there. */
    fn air_sun(height: f32, cosine: f32) -> vec3f {
      let spread = max(sun_spread(), 1e-5);
      let risen = smoothstep(-spread, spread, cosine - planet_horizon(clamp(height, 0.0, 1e9)));
      if (risen <= 0.0) { return vec3f(0.0); }
      if (height >= u.air_thickness) {
        // Outside of the air the ray may still pass through it on its way.
        let cross = planet_cross(height, cosine, u.air_thickness);
        if (cross.x <= 0.0) { return vec3f(1.0); }
        let r = u.planet_radius + height;
        let inside = (r * cosine + cross.x) / (u.planet_radius + u.air_thickness);
        return air_transmittance(u.air_thickness, inside) * risen;
      }
      return air_transmittance(height, cosine) * risen;
    }
  `,
})

/** Shader code that adds up the light that the air scatters along a ray. */
export const marchModule = module('atmosphere.march', {
  description: 'Light that the air scatters along a ray (Hillaire 2020).',
  uses: ['atmosphere.air', 'atmosphere.transmittance'],
  reads: [read('atmosphere.scattering', { as: 'air_scattering_table' })],
  code: wgsl`
    /** Light that arrives at a point after two or more scatterings, per lux of the sun. */
    fn air_scattered(height: f32, cosine: f32) -> vec3f {
      let size = vec2f(${tables.scattering.map((n) => n.toFixed(1)).join(', ')});
      let at = saturate(vec2f(cosine * 0.5 + 0.5, height / u.air_thickness));
      return textureSampleLevel(air_scattering_table, air_smooth,
        (at * (size - 1.0) + 0.5) / size, 0.0).rgb;
    }
    struct AirLight { light: vec3f, through: vec3f }
    /** Adds one step. Light and transmittance go on from those of the nearer steps, and visible is
     * the share of the sun that nothing but air hides. */
    fn air_step(so_far: AirLight, height: f32, cosine: f32, phases: vec2f, width: f32, visible: f32) -> AirLight {
      let air = air_at(height);
      let sun = air_sun(height, cosine) * visible;
      let source = sun * (air.rayleigh * phases.x + air.mie * phases.y)
        + air_scattered(height, cosine) * (air.rayleigh + air.mie);
      let through = exp(-air.extinction * width);
      // Exact for even air, so few steps lose no energy.
      let light = source * (1.0 - through) / max(air.extinction, vec3f(1e-12));
      return AirLight(so_far.light + so_far.through * light, so_far.through * through);
    }
    fn air_phases(direction: vec3f) -> vec2f {
      let cosine = dot(direction, sun_toward());
      return vec2f(air_rayleigh_phase(cosine), air_mie_phase(cosine));
    }
    /** Per lux of the sun, along a ray from a height. bend above 1 puts more steps near the start. */
    fn air_march(height: f32, direction: vec3f, from_: f32, to: f32, steps: i32, bend: f32) -> AirLight {
      var sum = AirLight(vec3f(0.0), vec3f(1.0));
      let phases = air_phases(direction);
      var near = 0.0;
      for (var i = 0; i < steps; i++) {
        let far = pow(f32(i + 1) / f32(steps), bend);
        let at = air_along(height, direction, sun_toward(), from_ + (to - from_) * mix(near, far, 0.5));
        sum = air_step(sum, at.x, at.y, phases, (to - from_) * (far - near), 1.0);
        near = far;
      }
      return sum;
    }
    /** What a ray from a height sees when nothing but air and ground is there, per lux of the sun. */
    fn air_view(height: f32, direction: vec3f, steps: i32, ground_light: f32) -> vec3f {
      let path = air_path(height, direction.y);
      if (path.from_ >= path.to) { return vec3f(0.0); }
      // Low down, most of the air of a ray is near.
      let bend = 1.0 + exp(-height / u.air_rayleigh_height) * select(1.0, 0.0, path.ground);
      let sum = air_march(height, direction, path.from_, path.to, steps, bend);
      if (!path.ground) { return sum.light; }
      let cosine = air_along(height, direction, sun_toward(), path.to).y;
      let straight = air_sun(0.0, cosine) * (max(cosine, 0.0) / 3.14159265);
      // Half of the scattered light at the ground is what the ground itself reflects.
      let sky = max(2.0 * air_scattered(0.0, cosine) - u.air_ground * straight, vec3f(0.0));
      let arriving = straight + sky / (1.0 + u.air_ground);
      return sum.light + sum.through * u.air_ground * arriving * ground_light;
    }
  `,
})
