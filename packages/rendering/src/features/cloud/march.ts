import { module, slot, wgsl } from '../../ir/build'
import type { FeaturePart } from '../../ir/compose'

/** Light that is scattered many times in three lobes: strength, share of the extinction that it
 * feels, and how far it goes on forwards. Fitted with `tests/cloud-reference.ts` to paths through even
 * slabs with a depth of 1 to 64 and a mean cosine of 0.85, which water drops have. The idea is that
 * of Wrenninge et al. 2013. */
export const lobes = [
  { strength: 0.9, extinction: 0.525, forward: 0.844 },
  { strength: 0.22, extinction: 0.132, forward: 0.423 },
  { strength: 0.036, extinction: 0.023, forward: -0.164 },
] as const
const three = (pick: (lobe: (typeof lobes)[number]) => number) =>
  `vec3f(${lobes.map((lobe) => pick(lobe).toFixed(4)).join(', ')})`
/** Widths of the steps towards the sun before the shared map goes on, m. */
const sunSteps = [16, 32, 64, 128, 256, 512, 1024]

/** Looks at the density in each step of a ray. */
const fine = 4

/** Shader code that follows rays through the clouds. */
export const cloudMarch: readonly FeaturePart[] = [
  slot('cloud.depth', {
    description:
      'Optical depth of the clouds between the sun and a place of cloud_place. A feature that keeps it in a map makes it cheap.',
    signature: 'fn cloud_depth(p: vec3f) -> f32',
    fallback: wgsl`
      let up = max(sun_toward().y, 0.05);
      let way = max(u.cloud_top - max(p.y, u.cloud_bottom), 0.0) / up;
      let start = max(u.cloud_bottom - p.y, 0.0) / up;
      var sum = 0.0;
      for (var i = 0; i < 6; i++) {
        let q = p + sun_toward() * (start + way * (f32(i) + 0.5) / 6.0);
        sum += cloud_density(q, way / 12.0);
      }
      return sum * way / 6.0 * u.cloud_extinction;
    `,
    uses: ['cloud.density', 'cloud.layer', 'sun.light'],
    space: 'none',
  }),
  module('cloud.light', {
    description: 'Light that reaches a place in a cloud, and what it sends towards the eye.',
    uses: ['cloud.density', 'cloud.layer', 'cloud.depth', 'sun.light'],
    code: wgsl`
      fn cloud_phase(cosine: f32, g: vec3f) -> vec3f {
        return (1.0 - g * g) / (4.0 * 3.14159265 * pow(1.0 + g * g - 2.0 * g * cosine, vec3f(1.5)));
      }
      /** Optical depth towards the sun: exact near the place, from the shared map further on. */
      fn cloud_sun_depth(p: vec3f, width: f32) -> f32 {
        var steps = array<f32, ${sunSteps.length}>(${sunSteps.map((n) => n.toFixed(1)).join(', ')});
        let toward = vec3f(sun_toward().x, max(sun_toward().y, 0.02), sun_toward().z);
        var sum = 0.0;
        var t = 0.0;
        for (var i = 0; i < ${sunSteps.length}; i++) {
          sum += steps[i] * cloud_density(p + toward * (t + 0.5 * steps[i]), max(width, 0.2 * steps[i]));
          t += steps[i];
        }
        return sum * u.cloud_extinction + cloud_depth(p + toward * t);
      }
      /** Share of diffuse light that passes a cloud of an optical depth (two streams). */
      fn cloud_diffuse(depth: f32) -> f32 { return 1.0 / (1.0 + 0.1125 * depth); }
    `,
  }),
  module('cloud.march', {
    description: 'Follows a ray through the clouds.',
    uses: [
      ...['cloud.density', 'cloud.layer', 'cloud.light', 'sky.planet', 'sun.light'],
      ...['sun.radiance', 'sky.ambient'],
    ],
    code: wgsl`
      struct CloudSeen {
        /** cd/m^2 */
        light: vec3f,
        through: f32,
        /** Mean distance of what is seen, m. */
        distance: f32,
      }
      /** Distances between which a ray from the camera is inside of the layer. x > y if it never is. */
      fn cloud_span(ray: vec3f) -> vec2f {
        let eye = planet_eye();
        let low = planet_cross(eye, ray.y, u.cloud_bottom);
        let high = planet_cross(eye, ray.y, u.cloud_top);
        let ground = planet_cross(eye, ray.y, 0.0);
        if (eye < u.cloud_bottom) {
          if (ground.x > 0.0) { return vec2f(1.0, 0.0); }
          return vec2f(low.y, high.y);
        }
        if (eye > u.cloud_top) {
          if (high.x <= 0.0) { return vec2f(1.0, 0.0); }
          return vec2f(high.x, select(high.y, low.x, low.x > 0.0));
        }
        return vec2f(0.0, select(high.y, low.x, low.x > 0.0));
      }
      /** Steps lie at fixed distances from the camera, a + a k, a + 2 a k and so on, so that they do not
       * slide through the clouds when the edge of the layer or something in front moves. start is a
       * number from 0 to 1 that shifts the samples within their steps. pixel is the width of the ray
       * per metre. */
      fn cloud_march(
        ray: vec3f, limit: f32, start: f32, first: f32, growth: f32, count: i32, pixel: f32,
      ) -> CloudSeen {
        var seen = CloudSeen(vec3f(0.0), 1.0, limit);
        let span = cloud_span(ray);
        let from_ = span.x;
        let to = min(span.y, limit);
        if (from_ >= to) { return seen; }
        let sun = sun_radiance(ray * from_);
        let sun_far = sun_radiance(ray * to);
        let above = sky_ambient(1.0);
        let below = sky_ambient(-1.0);
        let phase = cloud_phase(dot(ray, sun_toward()), ${three((lobe) => lobe.forward)})
          * ${three((lobe) => lobe.strength)};
        let base = first / growth;
        var i = floor(log(1.0 + from_ / base) / log(1.0 + growth));
        var near = from_;
        var through = vec3f(1.0);
        var weighted = 0.0;
        for (var n = 0; n < count && near < to; n++) {
          // Behind what is opaque only the light that went around remains, and it is smooth.
          if (seen.through < 0.002) { i += 1.0; }
          let far = min(base * (pow(1.0 + growth, i + 1.0) - 1.0), to);
          i += 1.0;
          let width = (far - near) / ${fine}.0;
          let begin = near;
          near = far;
          if (width <= 0.0) { continue; }
          let middle = cloud_place(ray * (begin + 0.5 * ${fine}.0 * width));
          if (cloud_allowed(middle, cloud_height(middle.y)) <= 0.0
            && cloud_allowed(cloud_place(ray * begin), cloud_height(cloud_place(ray * begin).y)) <= 0.0
            && cloud_allowed(cloud_place(ray * far), cloud_height(cloud_place(ray * far).y)) <= 0.0) {
            continue;
          }
          // Density varies faster than light: many looks at it share one towards the sun, from
          // where most of what the eye sees of this step is.
          var sum = 0.0;
          var visible = 0.0;
          var t = 0.0;
          for (var k = 0; k < ${fine}; k++) {
            let at = begin + (f32(k) + start) * width;
            let look = cloud_density(cloud_place(ray * at), at * pixel) * u.cloud_extinction * width;
            let shown = exp(-sum) * (1.0 - exp(-look));
            t += at * shown;
            visible += shown;
            sum += look;
          }
          if (visible <= 0.0) { continue; }
          t /= visible;
          let depth = sum;
          let p = cloud_place(ray * t);
          let to_sun = cloud_sun_depth(p, t * pixel);
          let reached = exp(-to_sun * ${three((lobe) => lobe.extinction)});
          let passed = exp(-depth * ${three((lobe) => lobe.extinction)});
          // Exact for even density within a step, so that few steps lose no energy.
          let share = through * (1.0 - passed) / ${three((lobe) => lobe.extinction)};
          seen.light += mix(sun, sun_far, saturate((t - from_) / (to - from_)))
            * dot(share * phase, reached);
          through *= passed;
          let left = exp(-depth);
          let height = cloud_height(p.y);
          let up = max(sun_toward().y, 0.2);
          let over = cloud_diffuse(to_sun * up);
          let under = cloud_diffuse(cloud_extent(p, height) * height);
          seen.light += 0.5 * (above * over + below * under) * (seen.through * (1.0 - left));
          weighted += t * seen.through * (1.0 - left);
          seen.through *= left;
        }
        if (seen.through < 0.9999) { seen.distance = weighted / (1.0 - seen.through); }
        return seen;
      }
      /** Rough optical depth of the whole cloud over a place. */
      fn cloud_extent(p: vec3f, height: f32) -> f32 {
        return 0.5 * (u.cloud_top - u.cloud_bottom) * u.cloud_extinction * cloud_allowed(p, height);
      }
    `,
  }),
]
