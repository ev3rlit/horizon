import { debugView, f32, input, module, pass, read, texture, vec3f, wgsl, write } from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'
import { refraction, waterMedium, waterOptics } from './optics'

/** Shows the water that `waterMesh` drew: what it mirrors, what lies under it, and what it scatters
 * itself, from above and from below. All light comes from the shared slots. The defaults are the
 * absorption of pure water (Pope and Fry 1997 at 610, 550 and 465 nm) and the scattering of clear
 * ocean water (Petzold 1972). Needs `lightingSlots`, `waterSlots` and `surfaces`. */
export const waterShading = defineFeature({
  id: 'water.shading',
  category: 'water',
  description: 'Reflection, refraction, absorption and scattering of water, and its foam.',
  parameters: {
    absorption: parameter.vector([0.264, 0.0565, 0.0101], 'Light that a metre of water swallows.', {
      minimum: 0,
      maximum: 100,
      unit: '1/m',
    }),
    scattering: parameter.vector([0.037, 0.037, 0.037], 'Light that a metre of water scatters.', {
      minimum: 0,
      maximum: 100,
      unit: '1/m',
    }),
    forward: parameter.number(0.92, 'Mean cosine of scattering by what floats in natural water.', {
      minimum: 0,
      maximum: 0.99,
    }),
    foam: parameter.color([0.55, 0.55, 0.55], 'Share of light that foam reflects (Whitlock 1982).'),
    shafts: parameter.integer(
      24,
      'Steps along rays under water, on which light that waves gather is seen. 0 shows none.',
      { minimum: 0, maximum: 128 },
    ),
    reactive: parameter.number(
      0.5,
      'How far temporal filters should mistrust the last picture where there is water.',
      { minimum: 0, maximum: 1 },
    ),
  },
  build: ({ absorption, scattering, forward, foam, shafts, reactive }) => [
    waterOptics,
    waterMedium({ absorption, scattering, forward }),
    module('water.sun', {
      description: 'Light of the sun once it is in the water.',
      uses: ['sun.light', 'sun.radiance', 'water.optics', 'water.medium'],
      code: wgsl`
        struct WaterSun {
          /** Illuminance on level water below its surface, lx, before clouds and shadows. */
          light: vec3f,
          /** Unit vector to where the light comes from inside of the water. */
          toward: vec3f,
        }
        fn water_sun(p: vec3f) -> WaterSun {
          let l = sun_toward();
          let high = max(l.y, 0.0);
          let bent = water_bent(high);
          return WaterSun(sun_radiance(p) * (high * (1.0 - water_fresnel(high, ${refraction}))),
            vec3f(l.x * ${(1 / refraction).toFixed(6)}, bent, l.z * ${(1 / refraction).toFixed(6)}));
        }
      `,
    }),
    texture('water.bed', {
      description: 'The opaque scene, with the light that reaches it through the water.',
      format: 'rgba16float',
      meaning:
        'rgb luminance, cd/m^2, below the surface that inside of the water; a share of the sun that reaches the surface of the water in the pixel',
    }),
    texture('water.window', {
      description: 'What the camera is in.',
      format: 'rg16float',
      meaning:
        'x depth of a pixel of the near plane below the surface of the water, m; y share of the sun that the clouds leave',
    }),
    pass.image('water.window', {
      description: 'Finds which part of the picture is under water.',
      // The picture is a window at the near plane, and waves may cross it.
      when: input('water.near'),
      writes: [write('water.window', { as: 'window', clear: [-1000, 1, 0, 0] })],
      program: {
        uses: ['frame.position', 'water.surface', 'cloud.transmittance'],
        code: wgsl`
          fn kernel(id: vec3u) -> Out {
            let place = frame_position((vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy), 1.0);
            let below = water_surface(place.xz).x - place.y;
            return Out(vec4f(clamp(below, -1000.0, 1000.0), cloud_transmittance(vec3f(0.0)), 0.0, 0.0));
          }
        `,
      },
    }),
    pass.image('water.bed', {
      description: 'Dims the light on what lies in the water, and gathers it where waves do.',
      reads: [
        read('scene.color', { as: 'color', stage: 'lighting' }),
        read('scene.depth', { as: 'depth' }),
        read('water.depth', { as: 'surface' }),
        read('water.shape', { as: 'shape' }),
      ],
      writes: [write('water.bed', { as: 'bed' })],
      program: {
        uses: [
          ...['frame.position', 'gbuffer.surface', 'gbuffer.codec', 'sun.light', 'sun.radiance'],
          ...['sun.visibility', 'cloud.transmittance', 'sky.irradiance', 'water.sun', 'water.medium'],
          ...['water.optics', 'water.place', 'water.coverage', 'water.caustics'],
        ],
        code: wgsl`
          fn kernel(id: vec3u) -> Out {
            let texel = vec2i(id.xy);
            let uv = (vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy);
            let above = textureLoad(surface, texel, 0);
            var lit = 0.0;
            if (above > 0.0) {
              let p = frame_position(uv, above);
              let n = water_normal(textureLoad(shape, texel, 0).xy);
              lit = sun_visibility(p, n) * cloud_transmittance(p);
            }
            var light = textureLoad(color, texel, 0).rgb;
            let d = textureLoad(depth, texel, 0);
            if (d > 0.0) {
              let p = frame_position(uv, d);
              let under = water_height(p.xz) - p.y;
              if (under > 0.0 && water_coverage(p.xz) >= 0.5) {
                let ground = gbuffer_load(texel);
                // The scene was lit as if the water was not there. On a matt surface sun and sky
                // brighten it by their irradiance, so the change of that is the change of its light.
                let sun = water_sun(p);
                let share = sun_visibility(p, ground.normal) * cloud_transmittance(p);
                let dry = sun_radiance(p) * (share * max(dot(ground.normal, sun_toward()), 0.0));
                let wet = sun.light / sun.toward.y * water_sun_left(under, sun.toward.y)
                  * (share * max(dot(ground.normal, sun.toward), 0.0) * water_caustics(p, under));
                let sky = sky_irradiance(ground.normal);
                light *= (wet + sky * water_sky_left(under)) / max(dry + sky, vec3f(1e-6))
                  * water_between(ground.albedo, under);
              }
            }
            return Out(vec4f(min(light, vec3f(65000.0)), lit));
          }
        `,
      },
    }),
    pass.image('water.shade', {
      description: 'Puts the water in front of the scene, or the camera into it.',
      reads: [
        read('scene.depth', { as: 'depth' }),
        read('water.depth', { as: 'surface' }),
        read('water.shape', { as: 'shape' }),
        read('water.lift', { as: 'lift' }),
        read('water.bed', { as: 'bed' }),
        read('water.window', { as: 'window' }),
      ],
      writes: [
        write('scene.color', { as: 'color', stage: 'water', mode: 'modify', blend: 'premultiplied' }),
      ],
      uniforms: { foam_albedo: vec3f(foam) },
      program: {
        uses: [
          ...['frame.position', 'sun.light', 'sun.radiance', 'sky.irradiance', 'environment.radiance'],
          ...['atmosphere.aerial', 'volume.integrated', 'temporal.phase'],
          ...['water.optics', 'water.medium', 'water.sun', 'water.mirror', 'water.beams'],
        ],
        code: shadeCode(shafts),
      },
    }),
    pass.image('water.reactive', {
      description: 'Tells temporal filters where water covers what the motion of the scene knows.',
      reads: [read('water.depth', { as: 'surface' })],
      writes: [
        write('scene.reactive', { as: 'reactive', blend: 'max', commutes: true, mode: 'modify' }),
      ],
      uniforms: { mistrust: f32(reactive) },
      program: wgsl`
        fn kernel(id: vec3u) -> Out {
          return Out(vec4f(select(0.0, u.mistrust, textureLoad(surface, vec2i(id.xy), 0) > 0.0)));
        }
      `,
    }),
    debugView('water.bed', {
      description: 'What lies under the water, as it is lit there.',
      resource: 'water.bed',
      show: 'pow(saturate(value.rgb * view.exposure), vec3f(1.0 / 2.2))',
    }),
    debugView('water.sunlit', {
      description: 'Share of the sun that reaches the surface of the water.',
      resource: 'water.bed',
      show: 'vec3f(value.a)',
    }),
  ],
})

const eta = refraction.toFixed(3)
const shadeCode = (shafts: number) => wgsl`
  fn screen_of(p: vec3f) -> vec3f {
    let q = view.viewProjection * vec4f(p, 1.0);
    let w = max(q.w, 1e-6);
    return vec3f(q.x / w * 0.5 + 0.5, 0.5 - q.y / w * 0.5, q.w);
  }
  fn extent_of() -> vec2f { return vec2f(textureDimensions(depth, 0)) * scale_depth; }
  /** What lies behind the water at a place of the screen. Pixels that show something in front of the
   * water have no part in it. rgb luminance, a how much of the place is behind. */
  fn behind(uv: vec2f, wall: f32) -> vec4f {
    let size = extent_of();
    let at = uv * size - 0.5;
    let f = fract(at);
    var sum = vec4f(0.0);
    for (var i = 0; i < 4; i++) {
      let c = vec2i(i & 1, i >> 1);
      let place = clamp(vec2i(floor(at)) + c, vec2i(0), vec2i(size) - 1);
      let w = mix(1.0 - f, f, vec2f(c));
      // Reversed depth: smaller is farther.
      if (textureLoad(depth, place, 0) < wall) {
        sum += vec4f(textureLoad(bed, place, 0).rgb, 1.0) * (w.x * w.y);
      }
    }
    return sum;
  }
  struct Bent {
    light: vec3f,
    /** Way through the water, m. */
    way: f32,
  }
  /** Follows a refracted ray to the ground that the screen knows. */
  fn through(p: vec3f, wall: f32, ray: vec3f, dir: vec3f, uv: vec2f) -> Bent {
    let size = extent_of();
    let last = vec2i(size) - 1;
    let own = textureLoad(depth, vec2i(uv * size), 0);
    // Without ground the water has no end.
    if (own <= 0.0) { return Bent(vec3f(0.0), 1e5); }
    let straight = frame_position(uv, own);
    var way = max(p.y - straight.y, 0.0) / max(-dir.y, 0.05);
    var best = Bent(textureLoad(bed, vec2i(uv * size), 0).rgb, length(straight - p));
    for (var i = 0; i < 4; i++) {
      let there = screen_of(p + dir * way);
      if (there.z <= view.near || any(there.xy < vec2f(0.0)) || any(there.xy > vec2f(1.0))) { break; }
      let d = textureLoad(depth, clamp(vec2i(there.xy * size), vec2i(0), last), 0);
      // Whatever is nearer than the surface hides the place that the ray goes to.
      if (d >= wall) { break; }
      if (d <= 0.0) { best = Bent(vec3f(0.0), 1e5); break; }
      let ground = frame_position((floor(there.xy * size) + 0.5) / size, d);
      let next = max(dot(ground - p, dir), 0.0);
      let step = abs(next - way);
      way = next;
      if (i == 3 || step < 0.01 * way) {
        let seen = behind(there.xy, wall);
        if (seen.a > 0.0) { best = Bent(seen.rgb / seen.a, way); }
        break;
      }
    }
    return best;
  }
  /** What the surface reflects of all but the sun, and in x of the second value the share. */
  struct Mirrored { light: vec3f, share: f32 }
  fn mirrored(p: vec3f, slope: vec2f, variance: f32, v: vec3f) -> Mirrored {
    let deviation = sqrt(0.5 * variance);
    let count = select(7, 1, variance < 1e-5);
    // Each facet stands for its neighbours too.
    let roughness = sqrt(min(0.6 * sqrt(variance), 1.0));
    var light = vec3f(0.0);
    var share = 0.0;
    var total = 0.0;
    var middle = vec3f(0.0);
    for (var i = 0; i < count; i++) {
      let facet = water_facet(i);
      let s = slope + facet.xy * deviation;
      let n = water_normal(s);
      // Area that the eye sees of it, per area of level water.
      let seen = max(v.y - dot(v.xz, s), 0.0);
      let w = facet.z * seen + 1e-5;
      let f = water_fresnel(max(dot(n, v), 0.01), ${eta});
      var r = reflect(-v, n);
      // Downwards there is more water, which mirrors the sky in turn.
      r = normalize(vec3f(r.x, max(abs(r.y), 0.005), r.z));
      if (i == 0) { middle = r; }
      light += w * f * environment_radiance(p, r, roughness);
      share += w * f;
      total += w;
    }
    share /= total;
    light /= total;
    let near = water_mirror(p, middle, roughness);
    return Mirrored(light * (1.0 - near.a) + near.rgb * share, share);
  }
  fn seen_from_above(p: vec3f, wall: f32, ray: vec3f, uv: vec2f, texel: vec2i) -> vec3f {
    let own = textureLoad(shape, texel, 0);
    let v = -ray;
    let l = sun_toward();
    let lit = textureLoad(bed, texel, 0).a;
    let light = sun_radiance(p) * lit;
    let mirror = mirrored(p, own.xy, own.w, v);
    var color = mirror.light
      + light * water_glitter(own.xy, own.w, l, v, sun_spread());

    var n = water_normal(own.xy);
    // A pixel can hold more of the near side of waves than its mean slope tells.
    n = normalize(n + v * max(0.05 - dot(n, v), 0.0));
    let dir = refract(ray, n, ${(1 / refraction).toFixed(6)});
    let sun = water_sun(p);
    let sky = sky_irradiance(vec3f(0.0, 1.0, 0.0));
    let under = through(p, wall, ray, dir, uv);
    let inside = under.light * exp(-water_extinction() * under.way)
      + water_scattered(under.way, max(-dir.y, 0.0), 0.0, sun.light * lit, sun.toward.y, sky);
    color += inside * ((1.0 - mirror.share) * ${(1 / refraction ** 2).toFixed(6)});

    if (own.z > 0.0) {
      let white = u.foam_albedo * ${1 / Math.PI}
        * (light * max(dot(water_normal(own.xy), l), 0.0) + sky_irradiance(water_normal(own.xy)));
      color = mix(color, white, own.z);
    }
    return color;
  }
  /** Light that the water scatters towards an eye inside of it. */
  fn water_glow(way: f32, ray: vec3f, depth_: f32, sun: WaterSun, lit: f32, sky: vec3f, texel: vec2i) -> vec3f {
    let even = water_scattered(way, -ray.y, depth_, sun.light * lit, sun.toward.y, sky);
    ${
      shafts > 0
        ? wgsl`
            // Waves gather the light of the sun into shafts. Their mean is what is there already.
            let loss = water_extinction();
            let reach = min(way, 6.0 / max(min(loss.r, min(loss.g, loss.b)), 0.05));
            // Jimenez 2014.
            let turn = 5.588238 * f32(temporal_phase() % 64u);
            let start = fract(52.9829189 * fract(dot(vec2f(texel) + turn, vec2f(0.06711056, 0.00583715))));
            var gathered = vec3f(0.0);
            var whole = vec3f(0.0);
            for (var i = 0; i < ${shafts}; i++) {
              let x = (f32(i) + start) / ${shafts}.0;
              let t = reach * x * x;
              let below = max(depth_ - ray.y * t, 0.0);
              let w = x * exp(-loss * t - water_sinking() * (below / sun.toward.y));
              gathered += w * water_beams(ray * t, below);
              whole += w;
            }
            let part = water_scattered(way, -ray.y, depth_, sun.light * lit, sun.toward.y, vec3f(0.0));
            return even + part * (gathered / max(whole, vec3f(1e-9)) - 1.0);`
        : 'return even;'
    }
  }
  fn seen_from_below(ray: vec3f, uv: vec2f, texel: vec2i, surface_: f32, ground: f32, depth_: f32) -> vec3f {
    let sun = water_sun(vec3f(0.0));
    let lit = textureLoad(window, texel, 0).y;
    let sky = sky_irradiance(vec3f(0.0, 1.0, 0.0));
    let loss = water_extinction();
    let size = extent_of();
    if (surface_ <= 0.0) {
      var way = 1e5;
      var end = vec3f(0.0);
      if (ground > 0.0) {
        way = length(frame_position(uv, ground));
        end = textureLoad(bed, texel, 0).rgb;
      }
      return end * exp(-loss * way) + water_glow(way, ray, depth_, sun, lit, sky, texel);
    }
    let p = frame_position(uv, surface_);
    let way = length(p);
    let own = textureLoad(shape, texel, 0);
    var n = water_normal(own.xy);
    n = normalize(n + ray * max(0.02 - dot(n, ray), 0.0));
    let f = water_fresnel(dot(n, ray), ${(1 / refraction).toFixed(6)});
    // Beyond the window through which the sky is seen, the surface is a mirror.
    let r = reflect(ray, -n);
    let down = max(-r.y, 0.05);
    let bottom = max(textureLoad(lift, texel, 0).y, 0.0) / down;
    let near = water_mirror(p, r, 0.0);
    var end = f * (water_scattered(bottom, down, 0.0, sun.light * lit, sun.toward.y, sky)
      + near.rgb * exp(-loss * bottom));
    if (f < 1.0) {
      let out = refract(ray, -n, ${eta});
      let roughness = sqrt(min(0.33 * sqrt(own.w), 1.0));
      var air = environment_radiance(p, normalize(vec3f(out.x, max(out.y, 0.01), out.z)), roughness);
      // What stands above the water shows on the screen as well.
      let there = screen_of(p + out * 30.0);
      if (there.z > view.near && all(there.xy > vec2f(0.0)) && all(there.xy < vec2f(1.0))) {
        let found = textureLoad(depth, vec2i(there.xy * size), 0);
        if (found > 0.0 && found < surface_) {
          let seen = behind(there.xy, surface_);
          air = mix(air, seen.rgb / max(seen.a, 1e-4), seen.a);
        }
      }
      // Slopes turn light that goes through by a third of what they turn a mirror image.
      let spread = 0.5 * own.w * ${((refraction - 1) ** 2).toFixed(6)} + sun_spread() * sun_spread() * 0.25;
      let away = out - sun_toward();
      air += sun_radiance(p) * lit * exp(-0.5 * dot(away, away) / spread) / (6.28318531 * spread);
      // A narrower cone holds the same light.
      end += (1.0 - f) * ${(refraction ** 2).toFixed(6)} * air * (1.0 - own.z)
        + own.z * 0.3 * ${1 / Math.PI} * (sun.light * lit + sky);
    }
    return end * exp(-loss * way) + water_glow(way, ray, depth_, sun, lit, sky, texel);
  }
  fn kernel(id: vec3u) -> Out {
    let texel = vec2i(id.xy);
    let uv = (vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy);
    let wall = textureLoad(surface, texel, 0);
    let ground = textureLoad(depth, texel, 0);
    let ray = frame_ray(uv);
    let below = textureLoad(window, texel, 0).x;
    if (below > 0.0) {
      let color = seen_from_below(ray, uv, texel, wall, ground, below);
      return Out(vec4f(clamp(color, vec3f(0.0), vec3f(65000.0)), 1.0));
    }
    if (wall <= 0.0) { return Out(vec4f(0.0)); }
    let p = frame_position(uv, wall);
    let color = seen_from_above(p, wall, ray, uv, texel);
    let away = length(p);
    let air = atmosphere_aerial(uv, away);
    let fog = volume_integrated(uv, away);
    let shown = (max(color, vec3f(0.0)) * air.a + air.rgb) * fog.a + fog.rgb;
    return Out(vec4f(min(shown, vec3f(65000.0)), 1.0));
  }
`
