import {
  cycle,
  extent,
  module,
  pass,
  read,
  sampler,
  slot,
  texture,
  update,
  wgsl,
  write,
} from '../../ir/build'
import { defineFeature } from '../../ir/feature'
import type { Module } from '../../ir/types'
import { areaLights, areaTableCode } from './area'
import { localLights } from './lights'
import { shadeModules } from './shade'

const pi = '3.14159265'

const terms = {
  distribution: 'fn brdf_distribution(nh: f32, alpha: f32) -> f32',
  masking: 'fn brdf_masking(nv: f32, nl: f32, alpha: f32) -> f32',
  fresnel: 'fn brdf_fresnel(f0: vec3f, vh: f32) -> vec3f',
  diffuse: 'fn brdf_diffuse(nv: f32, nl: f32, vh: f32, roughness: f32) -> f32',
} as const
type Term = keyof typeof terms
const bodies = {
  ggx: wgsl`
    // Trowbridge and Reitz 1975, Walter et al. 2007. Written so that it stays exact near nh = 1.
    let a = nh * alpha;
    let k = alpha / max(1.0 - nh * nh + a * a, 1e-12);
    return k * k * ${1 / Math.PI};
  `,
  beckmann: wgsl`
    let c = max(nh * nh, 1e-6);
    let a = alpha * alpha;
    return exp((c - 1.0) / (a * c)) / (${pi} * a * c * c);
  `,
  smith: wgsl`
    // Heitz 2014, height correlated. It includes the division by 4 nl nv.
    let a = alpha * alpha;
    let v = nl * sqrt(nv * nv * (1.0 - a) + a);
    let l = nv * sqrt(nl * nl * (1.0 - a) + a);
    return 0.5 / max(v + l, 1e-6);
  `,
  schlick: wgsl`
    let k = 1.0 - vh;
    let k2 = k * k;
    return f0 + (1.0 - f0) * (k2 * k2 * k);
  `,
  lambert: `return ${1 / Math.PI};\n`,
  burley: wgsl`
    // Burley 2012, scaled down by Lagarde and de Rousiers 2014 so that it gives off no more than it gets.
    let f90 = 0.5 * roughness + 2.0 * vh * vh * roughness;
    let l = 1.0 + (f90 - 1.0) * pow(1.0 - nl, 5.0);
    let v = 1.0 + (f90 - 1.0) * pow(1.0 - nv, 5.0);
    return l * v * mix(1.0, 1.0 / 1.51, roughness) * ${1 / Math.PI};
  `,
} as const

const part = (term: Term, name: keyof typeof bodies, description: string) => (): Module =>
  module(`brdf.${term}.${name}`, {
    description,
    fills: `brdf.${term}`,
    code: `${terms[term]} {\n${bodies[name]}}\n`,
  })

/** Terms of the reflectance of a surface. Add one to `surfaceShading` to use it in all lighting:
 * `extend(surfaceShading(), brdf.diffuse.burley())`. A term of your own is a module that fills the
 * same slot. */
export const brdf = {
  distribution: {
    ggx: part('distribution', 'ggx', 'Long tails, as measured on most materials.'),
    beckmann: part('distribution', 'beckmann', 'Gaussian slopes: highlights without long tails.'),
  },
  masking: { smith: part('masking', 'smith', 'Height correlated Smith for GGX.') },
  fresnel: { schlick: part('fresnel', 'schlick', 'Approximation by Schlick 1994.') },
  diffuse: {
    lambert: part('diffuse', 'lambert', 'Equal in all directions.'),
    burley: part('diffuse', 'burley', 'Brighter or darker at grazing angles, by roughness.'),
  },
} as const

/** Points of the Hammersley set and directions around a normal, for passes that integrate. */
export const sampling = module('lighting.sampling', {
  description: 'Evenly spread points, and half vectors distributed like GGX.',
  code: wgsl`
    fn sampling_point(i: u32, count: u32) -> vec2f {
      return vec2f((f32(i) + 0.5) / f32(count), f32(reverseBits(i)) * 2.3283064365386963e-10);
    }
    /** Half vector around +z with the density D(h) h.z of GGX. */
    fn sampling_ggx(point: vec2f, alpha: f32) -> vec3f {
      let whole = 1.0 + (alpha * alpha - 1.0) * point.y;
      let c = min(sqrt((1.0 - point.y) / whole), 1.0);
      let s = alpha * sqrt(point.y / whole);
      let phi = 6.2831853 * point.x;
      return vec3f(s * cos(phi), s * sin(phi), c);
    }
    /** Turns a vector from around +z to around a unit normal. */
    fn sampling_around(n: vec3f, v: vec3f) -> vec3f {
      // Duff et al. 2017.
      let side = select(-1.0, 1.0, n.z >= 0.0);
      let a = -1.0 / (side + n.z);
      let b = n.x * n.y * a;
      let x = vec3f(1.0 + side * n.x * n.x * a, side * b, -side * n.x);
      let y = vec3f(b, side + n.y * n.y * a, -n.y);
      return x * v.x + y * v.y + n * v.z;
    }
  `,
})

const tableSize = 64

/** How surfaces reflect light: replaceable terms of the BRDF, the table that makes them conserve
 * energy, and the modules that apply them to the sun, lamps and surroundings. Deferred lighting and
 * passes that draw forward share it. It has no pass per frame. */
export const surfaceShading = defineFeature({
  id: 'lighting.shading',
  category: 'lighting',
  description: 'The BRDF of surfaces, made of replaceable terms.',
  parameters: {},
  build: () => [
    slot('brdf.distribution', {
      description: 'Density of microfacets that face the half vector, 1/sr. `alpha` is roughness^2.',
      signature: terms.distribution,
      fallback: bodies.ggx,
    }),
    slot('brdf.masking', {
      description: 'Share of microfacets that are lit and seen, divided by 4 nl nv.',
      signature: terms.masking,
      fallback: bodies.smith,
    }),
    slot('brdf.fresnel', {
      description: 'Share of light that a facet reflects.',
      signature: terms.fresnel,
      fallback: bodies.schlick,
    }),
    slot('brdf.diffuse', {
      description: 'Diffuse reflectance per steradian of a white surface.',
      signature: terms.diffuse,
      fallback: bodies.lambert,
      unit: '1/sr',
    }),
    sampling,

    texture('lighting.tables', {
      description:
        'What the terms of the BRDF integrate to. In one texture, because WebGL 2 has few units.',
      format: 'rgba16float',
      shape: '2d-array',
      size: extent.fixed(tableSize, tableSize, 2),
      meaning:
        'layer 0: reflected share = f0 * r + g, over n.v and perceptual roughness; layer 1: elements xx, xz, zx, zz of the transform of area lights, over sqrt(1 - n.v) and perceptual roughness',
    }),
    cycle('lighting.tables', { update: update.once() }),
    pass.image('lighting.tables', {
      description:
        'Integrates the specular terms over the hemisphere (Karis 2013), and unpacks the fit for area lights.',
      cycle: 'lighting.tables',
      writes: [write('lighting.tables', { as: 'value' })],
      program: {
        uses: ['lighting.sampling', 'brdf.distribution', 'brdf.masking', 'brdf.fresnel'],
        code: wgsl`
          ${areaTableCode}
          fn kernel(id: vec3u) -> Out {
            if (id.z == 1u) { return Out(area_table(vec2f(id.xy) / ${tableSize - 1}.0)); }
            let nv = (f32(id.x) + 0.5) / ${tableSize}.0;
            let roughness = (f32(id.y) + 0.5) / ${tableSize}.0;
            let alpha = roughness * roughness;
            let v = vec3f(sqrt(1.0 - nv * nv), 0.0, nv);
            var sum = vec2f(0.0);
            for (var i = 0u; i < 1024u; i++) {
              let h = sampling_ggx(sampling_point(i, 1024u), alpha);
              let vh = max(dot(v, h), 0.0);
              let nl = 2.0 * vh * h.z - nv;
              if (nl <= 0.0) { continue; }
              // The samples follow GGX, so another distribution counts by its ratio to it.
              let a = h.z * alpha;
              let k = alpha / max(1.0 - h.z * h.z + a * a, 1e-12);
              let ratio = brdf_distribution(h.z, alpha) / (k * k * ${1 / Math.PI});
              let weight = 4.0 * brdf_masking(nv, nl, alpha) * nl * vh / h.z * ratio;
              let edge = brdf_fresnel(vec3f(0.0), vh).x;
              sum += weight * vec2f(1.0 - edge, edge);
            }
            return Out(vec4f(sum / 1024.0, 0.0, 1.0));
          }
        `,
      },
    }),

    module('lighting.surface', {
      description: 'Reflects light from a surface of the G-buffer. All shading models are here.',
      uses: [
        'gbuffer.codec',
        'surface.models',
        'brdf.distribution',
        'brdf.masking',
        'brdf.fresnel',
        'brdf.diffuse',
      ],
      reads: [read('lighting.tables', { as: 'lighting_tables' })],
      samplers: { lighting_clamped: sampler() },
      code: wgsl`
        /** A surface together with what all lights need to know about it. */
        struct Shaded {
          normal: vec3f,
          /** Unit vector to the eye. */
          view: vec3f,
          nv: f32,
          roughness: f32,
          alpha: f32,
          f0: vec3f,
          /** Diffuse reflectance after what the layers above keep. */
          diffuse: vec3f,
          /** Share that the specular layer reflects of an even environment. */
          specular: vec3f,
          /** Makes up for light that bounces between facets. */
          gain: vec3f,
          model: u32,
          transmission: f32,
          /** xyz along the grooves, w strength. */
          grooves: vec4f,
          /** x share of an even environment that the coat reflects, y its roughness, z weight. */
          coat: vec3f,
        }

        /** x and y of the reflected share f0 * x + y. */
        fn shading_reflectance(nv: f32, roughness: f32) -> vec2f {
          let edge = 0.5 / ${tableSize}.0;
          let at = clamp(vec2f(nv, roughness), vec2f(edge), vec2f(1.0 - edge));
          return textureSampleLevel(lighting_tables, lighting_clamped, at, 0, 0.0).xy;
        }
        /** Elements xx, xz, zx and zz of the transform from the specular lobe to a cosine lobe. */
        fn shading_lobe_transform(nv: f32, roughness: f32) -> vec4f {
          let at = vec2f(sqrt(saturate(1.0 - nv)), roughness) * ${((tableSize - 1) / tableSize).toFixed(7)}
            + ${(0.5 / tableSize).toFixed(7)};
          return textureSampleLevel(lighting_tables, lighting_clamped, at, 1, 0.0);
        }
        /** \`v\` is the unit vector to the eye. */
        fn shading_surface(surface: GBuffer, v: vec3f) -> Shaded {
          // Filament: below 0.045 the highlight of a point light is smaller than float allows.
          let roughness = clamp(surface.roughness, 0.045, 1.0);
          let nv = max(dot(surface.normal, v), 1e-3);
          let f0 = mix(vec3f(0.04), surface.albedo, surface.metallic);
          var share = shading_reflectance(nv, roughness);
          var grooves = vec4f(0.0);
          if (surface.model == MODEL_ANISOTROPIC) {
            grooves = model_anisotropy(surface.normal, surface.transmission);
            // The geometric mean of both directions is within a tenth of the exact share.
            let along = shading_reflectance(nv, roughness * sqrt(1.0 - 0.9 * grooves.w));
            let across = shading_reflectance(nv, min(roughness * sqrt(1.0 + grooves.w), 1.0));
            let e = vec2f(along.x + along.y, across.x + across.y);
            share = (along + across) * (sqrt(e.x * e.y) / (e.x + e.y));
          }
          // Turquin 2019: what single bounces lose comes back, tinted once more per bounce.
          let gain = 1.0 + f0 * (1.0 / max(share.x + share.y, 1e-3) - 1.0);
          let specular = (f0 * share.x + share.y) * gain;
          var coat = vec3f(0.0);
          if (surface.model == MODEL_CLEAR_COAT) {
            let layer = model_coat(surface.transmission);
            let smooth_ = max(layer.y, 0.045);
            let film = shading_reflectance(nv, smooth_);
            coat = vec3f((0.04 * film.x + film.y) * layer.x, smooth_, layer.x);
          }
          // The diffuse layer gets only what the specular one does not reflect, as in Unreal.
          return Shaded(
            surface.normal, v, nv, roughness, roughness * roughness, f0,
            surface.albedo * (1.0 - surface.metallic) * saturate(1.0 - specular),
            specular, gain, surface.model, surface.transmission, grooves, coat,
          );
        }

        /** D times V. \`spread\` is the sine of the angular radius of the light. */
        fn shading_lobe(nh: f32, nv: f32, nl: f32, alpha: f32, spread: f32) -> f32 {
          // A disc of light widens the lobe. With this amount a mirror shows its true luminance:
          // 1 / (4 pi alpha^2) = 1 / (pi spread^2).
          let wide = min(sqrt(alpha * alpha + 0.25 * spread * spread), 1.0);
          return brdf_distribution(nh, wide) * brdf_masking(nv, nl, alpha);
        }
        /** Lobe that is longer across the grooves than along them (Burley 2012, Heitz 2014). */
        fn shading_grooves(s: Shaded, h: vec3f, l: vec3f, nl: f32, spread: f32) -> f32 {
          let t = s.grooves.xyz;
          let b = cross(s.normal, t);
          let extra = 0.25 * spread * spread;
          let at = min(sqrt(pow(s.alpha * (1.0 - 0.9 * s.grooves.w), 2.0) + extra), 1.0);
          let ab = min(sqrt(pow(s.alpha * (1.0 + s.grooves.w), 2.0) + extra), 1.0);
          let q = vec3f(dot(t, h) / at, dot(b, h) / ab, dot(s.normal, h));
          let k = 1.0 / max(dot(q, q), 1e-9);
          let d = k * k / (${pi} * at * ab);
          let v = nl * length(vec3f(at * dot(t, s.view), ab * dot(b, s.view), s.nv));
          let w = s.nv * length(vec3f(at * dot(t, l), ab * dot(b, l), nl));
          return d * 0.5 / max(v + w, 1e-6);
        }
        /** Diffuse light that leaves towards the eye, per illuminance on a surface facing the
         * light. \`cosine\` may be negative. */
        fn shading_diffuse(s: Shaded, cosine: f32, vh: f32) -> vec3f {
          let nl = saturate(cosine);
          if (s.model == MODEL_THIN) {
            let through = s.transmission * saturate(-cosine);
            return s.diffuse * ((1.0 - s.transmission) * nl + through) * ${1 / Math.PI};
          }
          if (s.model == MODEL_SUBSURFACE) {
            // Light that enters beside the point. Wrapping by w and dividing by (1 + w)^2 keeps
            // the energy.
            let w = 0.5;
            let inside = saturate((cosine + w) / ((1.0 + w) * (1.0 + w)));
            return s.diffuse * mix(nl, inside, s.transmission) * ${1 / Math.PI};
          }
          return s.diffuse * (brdf_diffuse(s.nv, max(nl, 1e-4), vh, s.roughness) * nl);
        }
        /** Luminance towards the eye per illuminance on a surface that faces the light. \`l\` is the
         * unit vector to the light, and \`spread\` the sine of its angular radius. */
        fn shading_light(s: Shaded, l: vec3f, spread: f32) -> vec3f {
          let cosine = dot(s.normal, l);
          let h = normalize(l + s.view);
          let vh = saturate(dot(s.view, h));
          let diffuse = shading_diffuse(s, cosine, vh);
          if (cosine <= 0.0) { return diffuse * (1.0 - s.coat.x); }
          let nh = saturate(dot(s.normal, h));
          var lobe = 0.0;
          if (s.model == MODEL_ANISOTROPIC) { lobe = shading_grooves(s, h, l, cosine, spread); }
          else { lobe = shading_lobe(nh, s.nv, cosine, s.alpha, spread); }
          var color = diffuse + brdf_fresnel(s.f0, vh) * s.gain * (lobe * cosine);
          if (s.model == MODEL_CLEAR_COAT) {
            let film = shading_lobe(nh, s.nv, cosine, s.coat.y * s.coat.y, spread);
            let edge = brdf_fresnel(vec3f(0.04), vh).x;
            color = color * (1.0 - s.coat.x) + s.coat.z * edge * film * cosine;
          }
          return color;
        }
      `,
    }),
    ...areaLights,
    ...localLights,
    ...shadeModules,
  ],
})
