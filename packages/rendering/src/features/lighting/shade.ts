import { module, wgsl } from '../../ir/build'
import type { FeaturePart } from '../../ir/compose'

/** What lights a point: the sun, the lamps and the surroundings, for any pass that shades. */
export const shadeModules: readonly FeaturePart[] = [
  module('lighting.sun', {
    description: 'Light of the sun that a surface reflects.',
    uses: ['lighting.surface', 'sun.light', 'sun.radiance', 'cloud.transmittance'],
    code: wgsl`
      /** Luminance towards the eye while a share \`visible\` of the sun is not hidden, cd/m^2. */
      fn sun_reflected(s: Shaded, p: vec3f, visible: f32) -> vec3f {
        let light = shading_light(s, sun_toward(), sun_spread());
        if (visible <= 0.0 || all(light <= vec3f(0.0))) { return vec3f(0.0); }
        return light * sun_radiance(p) * (visible * cloud_transmittance(p));
      }
    `,
  }),
  module('lighting.surroundings', {
    description: 'Light of the surroundings that a surface reflects.',
    uses: [
      'lighting.surface',
      'surface.models',
      'sky.irradiance',
      'environment.radiance',
      'probe.irradiance',
    ],
    code: wgsl`
      /** What is known about the surroundings of a point beyond the slots. */
      struct Surroundings {
        /** Mean direction in which nothing is in the way. */
        open: vec3f,
        /** Share of the light of the surroundings that arrives. */
        visible: f32,
        /** rgb irradiance, lx; a confidence. */
        diffuse: vec4f,
        /** rgb luminance from the mirror direction, cd/m^2; a confidence. */
        mirror: vec4f,
      }
      fn ambient_irradiance(p: vec3f, normal: vec3f, open: vec3f, known: vec4f) -> vec3f {
        var light = known.rgb * known.a;
        if (known.a < 1.0) {
          let probe = probe_irradiance(p, normal);
          let sky = mix(sky_irradiance(open), probe.rgb, probe.a);
          light += sky * (1.0 - known.a);
        }
        return light;
      }
      /** Where a rough surface mostly reflects from, which is nearer to the normal than the mirror
       * direction (Lagarde and de Rousiers 2014). */
      fn ambient_direction(normal: vec3f, view_: vec3f, roughness: f32) -> vec3f {
        let mirror = reflect(-view_, normal);
        let smooth_ = 1.0 - roughness;
        return normalize(mix(normal, mirror, smooth_ * (sqrt(smooth_) + roughness)));
      }
      fn ambient_layer(s: Shaded, p: vec3f, normal: vec3f, roughness: f32, known: vec4f) -> vec3f {
        var light = known.rgb * known.a;
        if (known.a < 1.0) {
          let toward = ambient_direction(normal, s.view, roughness);
          light += environment_radiance(p, toward, roughness) * (1.0 - known.a);
        }
        return light;
      }
      /** Occlusion of the specular layer (Lagarde and de Rousiers 2014): a mirror sees past what
       * darkens a rough surface. */
      fn ambient_occlusion(nv: f32, visible: f32, roughness: f32) -> f32 {
        return saturate(pow(nv + visible, exp2(-16.0 * roughness - 1.0)) - 1.0 + visible);
      }
      /** Luminance towards the eye, cd/m^2. */
      fn ambient_reflected(s: Shaded, p: vec3f, around: Surroundings) -> vec3f {
        // Jimenez et al. 2016: light that bounces inside of a bright crevice.
        let a = 2.0404 * s.diffuse - 0.3324;
        let b = -4.7951 * s.diffuse + 0.6417;
        let c = 2.7552 * s.diffuse + 0.6903;
        let v = around.visible;
        let share = max(vec3f(v), ((v * a + b) * v + c) * v);
        var light = ambient_irradiance(p, s.normal, around.open, around.diffuse);
        if (s.model == MODEL_THIN) {
          let behind = ambient_irradiance(p, -s.normal, -s.normal, vec4f(0.0));
          light = mix(light, behind, s.transmission);
        }
        var color = s.diffuse * light * share * ${1 / Math.PI};
        var normal = s.normal;
        if (s.model == MODEL_ANISOTROPIC) {
          // Filament: the normal of the reflection leans over the grooves.
          let across = cross(s.grooves.xyz, s.view);
          let leaning = cross(across, s.grooves.xyz);
          normal = normalize(mix(s.normal, normalize(leaning + s.normal * 1e-3), s.grooves.w * 0.5
            * saturate(5.0 * s.roughness)));
        }
        color += s.specular * ambient_layer(s, p, normal, s.roughness, around.mirror)
          * ambient_occlusion(s.nv, v, s.roughness);
        if (s.model == MODEL_CLEAR_COAT) {
          color = color * (1.0 - s.coat.x) + s.coat.x
            * ambient_layer(s, p, s.normal, s.coat.y, vec4f(0.0)) * ambient_occlusion(s.nv, v, s.coat.y);
        }
        return color;
      }
    `,
  }),
  module('lighting.forward', {
    description:
      'All light at once for passes that draw over the opaque scene, such as glass, water and particles, or that render from somewhere else.',
    uses: [
      'gbuffer.codec',
      'lighting.surface',
      'lighting.sun',
      'lighting.local',
      'lighting.surroundings',
      'sun.visibility',
      'atmosphere.aerial',
      'volume.integrated',
    ],
    code: wgsl`
      /** Luminance of a surface at p towards an eye in the direction \`v\`, cd/m^2. */
      fn forward_light(surface: GBuffer, p: vec3f, v: vec3f) -> vec3f {
        let s = shading_surface(surface, v);
        let around = Surroundings(surface.normal, surface.occlusion, vec4f(0.0), vec4f(0.0));
        let sun = sun_reflected(s, p, sun_visibility(p, surface.normal));
        return sun + local_light(s, p, surface.normal, sun) + ambient_reflected(s, p, around);
      }
      /** Puts the air and the fog in front of something at a distance along a pixel, m. Premultiplied
       * colours pass their coverage. */
      fn forward_air(color: vec3f, coverage: f32, uv: vec2f, distance: f32) -> vec3f {
        let air = atmosphere_aerial(uv, distance);
        let fog = volume_integrated(uv, distance);
        let behind = color * air.a + air.rgb * coverage;
        return behind * fog.a + fog.rgb * coverage;
      }
    `,
  }),
]
