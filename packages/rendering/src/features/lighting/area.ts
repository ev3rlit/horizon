import { module, wgsl } from '../../ir/build'
import type { FeaturePart } from '../../ir/compose'
import { areaTable } from './area-table'

const { size, base64 } = areaTable
const words = [
  ...new Uint32Array(Uint8Array.from(atob(base64), (letter) => letter.charCodeAt(0)).buffer),
]
/** `fn area_table(at: vec2f) -> vec4f`: elements xx, xz, zx and zz of the transform that turns the
 * specular lobe into a cosine lobe, over sqrt(1 - n.v) and perceptual roughness. */
export const areaTableCode: string = wgsl`
  const AREA_TABLE = array<vec2u, ${size * size}>(
    ${Array.from({ length: size * size }, (_, i) => `vec2u(${words[i * 2]}u, ${words[i * 2 + 1]}u)`).join(', ')}
  );
  fn area_entry(x: u32, y: u32) -> vec4f {
    let packed = AREA_TABLE[min(y, ${size - 1}u) * ${size}u + min(x, ${size - 1}u)];
    return vec4f(unpack2x16float(packed.x), unpack2x16float(packed.y));
  }
  fn area_table(at: vec2f) -> vec4f {
    let place = at * ${size - 1}.0;
    let i = vec2u(place);
    let part = fract(place);
    return mix(
      mix(area_entry(i.x, i.y), area_entry(i.x + 1u, i.y), part.x),
      mix(area_entry(i.x, i.y + 1u), area_entry(i.x + 1u, i.y + 1u), part.x), part.y);
  }
`
/** A sphere looks like a disc. This polygon has as much area and hides its corners in the blur. */
const corners = 12
const ring = Math.sqrt((2 * Math.PI) / (corners * Math.sin((2 * Math.PI) / corners)))

/** Light from surfaces that glow evenly: rectangles and spheres. The specular lobe is a cosine lobe
 * under a linear transform, which has an exact integral over polygons (Heitz et al. 2016). */
export const areaLights: readonly FeaturePart[] = [
  module('lighting.area', {
    description: 'Integrates the lobes of a surface over glowing rectangles and spheres.',
    uses: ['lighting.surface', 'surface.models'],
    code: wgsl`
      /** The part of a cosine integral that belongs to one edge between unit vectors. */
      fn area_edge(a: vec3f, b: vec3f) -> vec3f {
        // Hill and Heitz 2016: a fit of acos(x) / (2 pi sin(acos(x))).
        let x = dot(a, b);
        let y = abs(x);
        let fit = (0.8543985 + (0.4965155 + 0.0145206 * y) * y)
          / (3.4175940 + (4.1616724 + y) * y);
        let scale = select(0.5 * inverseSqrt(max(1.0 - x * x, 1e-7)) - fit, fit, x > 0.0);
        return cross(a, b) * scale;
      }
      /** Share of a cosine lobe around +z that a convex polygon covers, cut at the horizon. */
      fn area_polygon(corners: array<vec3f, ${corners + 1}>, count: u32) -> f32 {
        var points = corners;
        var sum = vec3f(0.0);
        var leaves = vec3f(0.0);
        var enters = vec3f(0.0);
        var crossed = false;
        for (var i = 0u; i < count; i++) {
          let a = points[i];
          let b = points[select(i + 1u, 0u, i + 1u == count)];
          if (a.z <= 0.0 && b.z <= 0.0) { continue; }
          var first = a;
          var second = b;
          if (a.z <= 0.0 || b.z <= 0.0) {
            crossed = true;
            let cut = vec3f((a * b.z - b * a.z).xy / (b.z - a.z), 0.0);
            if (a.z <= 0.0) { first = cut; enters = cut; } else { second = cut; leaves = cut; }
          }
          sum += area_edge(normalize(first), normalize(second));
        }
        if (crossed) { sum += area_edge(normalize(leaves), normalize(enters)); }
        return saturate(abs(sum.z));
      }
      /** Share of a cosine lobe around +z that a sphere covers. \`c\` is the cosine to its centre and
       * \`squared\` the squared sine of its angular radius. */
      fn area_sphere(c: f32, squared: f32) -> f32 {
        if (c * c > squared) { return max(c, 0.0) * squared; }
        // Lagarde and de Rousiers 2014, section 4.7.1, for a sphere that the horizon cuts.
        let sine = sqrt(max(1.0 - c * c, 1e-8));
        let x = sqrt(max(1.0 / squared - 1.0, 1e-8));
        let y = clamp(-x * c / sine, -1.0, 1.0);
        let z = sine * sqrt(1.0 - y * y);
        return saturate(((c * acos(y) - x * z) * squared + atan(z / x)) * ${1 / Math.PI});
      }

      struct AreaLobe {
        /** Rows of a frame with the normal as z and the eye in the plane of x and z. */
        x: vec3f,
        y: vec3f,
        z: vec3f,
        transform: vec4f,
      }
      fn area_lobe(s: Shaded, roughness: f32) -> AreaLobe {
        let along = s.view - s.normal * dot(s.view, s.normal);
        // Seen from straight above every direction will do.
        let other = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), abs(s.normal.x) > 0.7);
        let flat_ = cross(s.normal, other);
        let x = normalize(select(flat_, along, dot(along, along) > 1e-8));
        return AreaLobe(x, cross(s.normal, x), s.normal,
          shading_lobe_transform(s.nv, roughness));
      }
      /** From the world to where the specular lobe is a cosine lobe around +z. */
      fn area_transform(lobe: AreaLobe, p: vec3f) -> vec3f {
        let q = vec3f(dot(lobe.x, p), dot(lobe.y, p), dot(lobe.z, p));
        let t = lobe.transform;
        return vec3f(t.x * q.x + t.y * q.z, q.y, t.z * q.x + t.w * q.z);
      }
      struct PreparedArea {
        base: AreaLobe,
        coat: AreaLobe,
      }
      fn area_prepare(s: Shaded) -> PreparedArea {
        let base = area_lobe(s, s.roughness);
        var coat = base;
        if (s.model == MODEL_CLEAR_COAT && s.coat.y != s.roughness) {
          coat.transform = shading_lobe_transform(s.nv, s.coat.y);
        }
        return PreparedArea(base, coat);
      }
      fn area_specular(s: Shaded, lobe: AreaLobe, corners: array<vec3f, ${corners}>, count: u32) -> f32 {
        var points = corners;
        var clipped: array<vec3f, ${corners + 1}>;
        var used = 0u;
        // The cosine lobe reaches a little below the true horizon, where a light must not count.
        for (var i = 0u; i < count; i++) {
          let a = points[i];
          let b = points[select(i + 1u, 0u, i + 1u == count)];
          let high = dot(a, s.normal);
          let next = dot(b, s.normal);
          if (high > 0.0) {
            clipped[used] = area_transform(lobe, a);
            used++;
          }
          if (used < ${corners + 1}u && (high > 0.0) != (next > 0.0)) {
            clipped[used] = area_transform(lobe, mix(a, b, high / (high - next)));
            used++;
          }
        }
        if (used < 3u) { return 0.0; }
        return area_polygon(clipped, used);
      }
      /** Joins the layers. \`front\` and \`back\` are the shares of the cosine lobes on both sides. */
      fn area_layers(
        s: Shaded, prepared: PreparedArea, front: f32, back: f32, wrapped: f32, corners: array<vec3f, ${corners}>, count: u32,
      ) -> vec3f {
        var share = front;
        if (s.model == MODEL_THIN) { share = mix(front, back, s.transmission); }
        if (s.model == MODEL_SUBSURFACE) { share = mix(front, wrapped, s.transmission); }
        var color = s.diffuse * share + s.specular * area_specular(s, prepared.base, corners, count);
        if (s.model == MODEL_CLEAR_COAT) {
          color = color * (1.0 - s.coat.x) + s.coat.x * area_specular(s, prepared.coat, corners, count);
        }
        return color;
      }
      /** How the diffuse light inside of a subsurface material answers to a direction. */
      fn area_wrapped(cosine: f32, share: f32) -> f32 {
        return saturate((cosine + 0.5) / 2.25) * share;
      }

      /** Light reflected to the eye from a rectangle of luminance 1. \`center\` is relative to the
       * surface, and \`x\` and \`y\` are half its edges, m. The caller checks that its front faces here. */
      fn area_rectangle(s: Shaded, center: vec3f, x: vec3f, y: vec3f) -> vec3f {
        return area_rect_prepared(s, area_prepare(s), center, x, y);
      }
      fn area_rect_prepared(s: Shaded, prepared: PreparedArea, center: vec3f, x: vec3f, y: vec3f) -> vec3f {
        var corners: array<vec3f, ${corners}>;
        corners[0] = center - x - y;
        corners[1] = center + x - y;
        corners[2] = center + x + y;
        corners[3] = center - x + y;
        let lobe = prepared.base;
        var above: array<vec3f, ${corners + 1}>;
        var below: array<vec3f, ${corners + 1}>;
        for (var i = 0u; i < 4u; i++) {
          let c = corners[i];
          above[i] = vec3f(dot(lobe.x, c), dot(lobe.y, c), dot(lobe.z, c));
          below[i] = above[i] * vec3f(1.0, 1.0, -1.0);
        }
        let front = area_polygon(above, 4u);
        var back = 0.0;
        if (s.model == MODEL_THIN) { back = area_polygon(below, 4u); }
        let squared = dot(center, center);
        let toward = center * inverseSqrt(squared);
        let facing = 4.0 * abs(dot(cross(x, y), toward)) / (3.14159265 * squared);
        let wrapped = area_wrapped(dot(s.normal, toward), min(facing, 1.0));
        return area_layers(s, prepared, front, back, wrapped, corners, 4u);
      }
      /** The same for a sphere of luminance 1. */
      fn area_ball(s: Shaded, center: vec3f, radius: f32) -> vec3f {
        return area_ball_prepared(s, area_prepare(s), center, radius);
      }
      fn area_ball_prepared(s: Shaded, prepared: PreparedArea, center: vec3f, radius: f32) -> vec3f {
        let squared = max(dot(center, center), 1e-8);
        let toward = center * inverseSqrt(squared);
        // From inside of the sphere all directions glow.
        let sine = min(radius * radius / squared, 0.9999);
        let c = dot(s.normal, toward);
        var corners: array<vec3f, ${corners}>;
        let side = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(toward.y) > 0.7);
        let wide = ${ring.toFixed(6)} * sqrt(sine / (1.0 - sine));
        let x = normalize(cross(side, toward)) * wide;
        let y = cross(toward, x);
        for (var i = 0u; i < ${corners}u; i++) {
          let angle = f32(i) * ${((2 * Math.PI) / corners).toFixed(7)};
          corners[i] = toward + x * cos(angle) + y * sin(angle);
        }
        return area_layers(
          s, prepared, area_sphere(c, sine), area_sphere(-c, sine), area_wrapped(c, sine), corners, ${corners}u);
      }
    `,
  }),
]
