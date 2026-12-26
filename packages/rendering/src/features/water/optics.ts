import { f32, module, vec3f, wgsl } from '../../ir/build'
import type { Module } from '../../ir/types'

/** Refractive index of water for visible light. */
export const refraction = 1.333
/** Share of even light from below that the surface turns back, 1 - (1 - 0.0664) / 1.333^2. */
const kept = 0.4746
/** Share of even light from above that enters. */
const entered = 0.9336
/** Mean cosine of even light once it is in the water. */
const inclined = 0.83

/** How light crosses a surface of water, and what a rough surface does to a mirror image and to the
 * sun. */
export const waterOptics: Module = module('water.optics', {
  description: 'Fresnel, refraction and the glitter of a surface with a normal distribution of slopes.',
  code: wgsl`
    /** Share of unpolarised light that a smooth surface reflects. eta is the refractive index behind
     * it over the one before it. */
    fn water_fresnel(cosine: f32, eta: f32) -> f32 {
      let c = saturate(cosine);
      let g2 = eta * eta - 1.0 + c * c;
      if (g2 <= 0.0) { return 1.0; }
      let g = sqrt(g2);
      let a = (g - c) / (g + c);
      let b = (c * (g + c) - 1.0) / (c * (g - c) + 1.0);
      return 0.5 * a * a * (1.0 + b * b);
    }
    fn water_normal(slope: vec2f) -> vec3f {
      return normalize(vec3f(-slope.x, 1.0, -slope.y));
    }
    /** Six points and the middle of a normal distribution with a variance of 1 along both axes
     * (Stroud and Secrest 1963, exact for polynomials up to degree 5). xy place, z weight. */
    fn water_facet(i: i32) -> vec3f {
      if (i == 0) { return vec3f(0.0, 0.0, 0.5); }
      let angle = 1.04719755 * f32(i);
      return vec3f(2.0 * cos(angle), 2.0 * sin(angle), 1.0 / 12.0);
    }
    /** Smith's sum for normally distributed slopes: how much facets hide each other from a direction
     * with a cosine, for a variance of the slopes along one axis. */
    fn water_hidden(cosine: f32, variance: f32) -> f32 {
      let c = max(cosine, 1e-4);
      let a = c / sqrt(max(2.0 * variance * (1.0 - c * c), 1e-12));
      if (a >= 1.6) { return 0.0; }
      // Walter et al. 2007.
      return (1.0 - 1.259 * a + 0.396 * a * a) / (3.535 * a + 2.181 * a * a);
    }
    /** Luminance of the reflected sun per illuminance on a surface that faces it (Cox and Munk
     * 1954). l and v point to the sun and to the eye, variance is that of both axes together, and
     * spread the sine of the radius of the sun. */
    fn water_glitter(slope: vec2f, variance: f32, l: vec3f, v: vec3f, spread: f32) -> f32 {
      let h = normalize(l + v);
      if (l.y <= 0.0 || h.y <= 0.0) { return 0.0; }
      // The disc of the sun is as wide as slopes with a quarter of its variance would make it.
      let own = 0.5 * variance + spread * spread / 16.0;
      let away = -h.xz / h.y - slope;
      let density = exp(-0.5 * dot(away, away) / own) / (6.28318531 * own);
      // Area of the surface that the eye sees, per area of level water.
      let seen = max(v.y - dot(v.xz, slope), 0.05);
      let hidden = 1.0 + water_hidden(abs(v.y), own) + water_hidden(l.y, own);
      let h2 = h.y * h.y;
      return water_fresnel(dot(v, h), ${refraction}) * density / (4.0 * h2 * h2 * seen * hidden);
    }
  `,
})

export type MediumOptions = Readonly<{
  absorption: readonly number[]
  scattering: readonly number[]
  forward: number
}>
/** Light inside of the water. Scattering that hardly turns the light counts as none: with a mean
 * cosine g, scattering s acts like s (1 - g) in all directions (van de Hulst 1980). */
export const waterMedium = ({ absorption, scattering, forward }: MediumOptions): Module =>
  module('water.medium', {
    description: 'What water absorbs and scatters.',
    uniforms: {
      water_absorption: vec3f(absorption, '1/m'),
      water_scattering: vec3f(
        scattering.map((value) => value * (1 - forward)),
        '1/m',
      ),
      water_forward: f32(forward),
    },
    code: wgsl`
      /** Loss along a ray that is looked along, 1/m. */
      fn water_extinction() -> vec3f { return u.water_absorption + u.water_scattering; }
      /** Loss of light on its way down, most of which goes on when it is scattered, 1/m. */
      fn water_sinking() -> vec3f { return u.water_absorption + 0.5 * u.water_scattering; }
      /** Cosine to the vertical inside of the water of light that came with a cosine. */
      fn water_bent(cosine: f32) -> f32 {
        return sqrt(1.0 - (1.0 - cosine * cosine) * ${(1 / refraction ** 2).toFixed(6)});
      }
      /** Chandrasekhar's H for isotropic scattering, as fitted by Hapke 1981. root is the square root
       * of the share of light that an encounter takes away. */
      fn water_bounces(cosine: f32, root: vec3f) -> vec3f {
        return (1.0 + 2.0 * cosine) / (1.0 + 2.0 * cosine * root);
      }
      /** Integral of exp(-rate t) from 0 to way. */
      fn water_sum(rate: vec3f, way: f32) -> vec3f {
        let x = rate * way;
        let short_ = way * (1.0 - 0.5 * x * (1.0 - x / 3.0));
        let safe = select(rate, vec3f(1e-9), abs(rate) < vec3f(1e-9));
        return select((1.0 - exp(-min(x, vec3f(60.0)))) / safe, short_, abs(x) < vec3f(1e-3));
      }
      /** Light that the water sends back along a ray that starts at a depth, m, and sinks by \`fall\`
       * per metre of its way. sun is the illuminance on level water after the surface took its
       * share, bent the cosine of its light inside, and sky the irradiance from everywhere else.
       * Luminance inside of the water, cd/m^2. */
      fn water_scattered(way: f32, fall: f32, depth: f32, sun: vec3f, bent: f32, sky: vec3f) -> vec3f {
        let loss = water_extinction();
        let sinking = water_sinking();
        let root = sqrt(u.water_absorption / max(loss, vec3f(1e-9)));
        let up = abs(fall);
        // Chandrasekhar's H counts what is scattered back into a ray that goes down. Upwards the
        // light only grows to what it is at the surface.
        let growth = select(loss, sinking, fall < 0.0);
        // One encounter is exact. The others need room, which a thin layer does not have.
        let room = 1.0 - exp(-loss * way);
        let seen = water_bounces(up, root);
        let from_sun = sun / bent * mix(vec3f(1.0), seen * water_bounces(bent, root), room)
          * exp(-sinking * (depth / bent)) * water_sum(loss + growth * (fall / bent), way);
        let from_sky = sky * ${(entered / inclined).toFixed(4)}
          * mix(vec3f(1.0), seen * water_bounces(${inclined}, root), room)
          * exp(-sinking * (depth / ${inclined})) * water_sum(loss + growth * (fall / ${inclined}), way);
        let first = u.water_scattering * ${1 / (4 * Math.PI)} * (from_sun + from_sky);
        // What the surface keeps in comes back from everywhere, again and again.
        let back = (1.0 - root) / (1.0 + root) * room * room;
        let entering = sun + sky * ${entered};
        return first + entering * exp(-sinking * (depth / ${inclined}))
          * (${(kept / Math.PI).toFixed(6)} * back * back / (1.0 - ${kept} * back));
      }
      /** What is left of the light on a surface at a depth: rgb for the sun, whose light is bent. */
      fn water_sun_left(depth: f32, bent: f32) -> vec3f {
        return exp(-water_sinking() * (depth / bent));
      }
      fn water_sky_left(depth: f32) -> vec3f {
        return ${entered} * exp(-water_sinking() * (depth / ${inclined}));
      }
      /** Light that goes up and down between a surface with a reflectance and the water above it. */
      fn water_between(reflectance: vec3f, depth: f32) -> vec3f {
        return 1.0 / (1.0 - ${kept} * reflectance * exp(-2.0 / ${inclined} * depth * water_sinking()));
      }
    `,
  })
