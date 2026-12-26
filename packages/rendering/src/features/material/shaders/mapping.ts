import { module, read, wgsl } from '../../../ir/build'
import type { Module } from '../../../ir/types'

export const mappingModule: Module = module('field.mappings', {
  description: 'Ways to lay the texture layers of a surface over it.',
  uses: ['surface.types', 'field.values', 'field.points', 'field.noise', 'scene.surfaceTextures'],
  reads: [read('scene.surfaces', { as: 'mapped_surfaces' })],
  code: wgsl`
    struct Tap {
      uv: vec2f,
      dx: vec2f,
      dy: vec2f,
      weight: f32,
      /** Unit world directions in which u grows and v shrinks: x and y of a normal map. */
      along: vec3f,
      up: vec3f,
      /** Change of u and v per metre. */
      rate: vec2f,
      /** Whole repeats of the texture that uv leaves out. */
      whole: vec2i,
    }
    /** Up to three places of a texture that are blended. */
    struct Taps { a: Tap, b: Tap, c: Tap }

    fn taps_one(a: Tap) -> Taps {
      let none = Tap(a.uv, a.dx, a.dy, 0.0, a.along, a.up, a.rate, a.whole);
      return Taps(a, none, none);
    }
    fn taps_uv(input: SurfaceInput, scale: vec2f, offset: vec2f, pixel: f32) -> Taps {
      let at = point_uv(input, pixel);
      let up = cross(input.normal, input.tangent.xyz) * input.tangent.w;
      let rate = vec2f(length(at.turn[0]), length(at.turn[1]));
      return taps_one(Tap(input.uv * scale + offset, input.dx * scale, input.dy * scale, 1.0,
        input.tangent.xyz, up, rate * scale, vec2i(0)));
    }
    /** Looks along one axis of a point at the plane of the other two. */
    fn tap_plane(input: SurfaceInput, at: Point, axis: i32, size: f32, weight: f32) -> Tap {
      let facing = select(-1.0, 1.0, dot(at.turn[axis], input.normal) >= 0.0);
      // The texture stands upright on walls and is not mirrored on any side.
      let u = select(0, 2, axis == 0);
      let v = select(1, 2, axis == 1);
      let turned = select(facing, -facing, axis == 0);
      let sign_v = select(-1.0, 1.0, axis == 1);
      // Even numbers of repeats let the patches of taps_stochastic join at cell borders, too.
      let steps = max(round(vec2f(at.size[u], at.size[v]) / (2.0 * size)) * 2.0, vec2f(2.0));
      let k = steps / vec2f(at.size[u], at.size[v]) * vec2f(turned, sign_v);
      let x = dpdx(input.position);
      let y = dpdy(input.position);
      return Tap(
        vec2f(at.place[u], at.place[v]) * k,
        vec2f(dot(at.turn[u], x), dot(at.turn[v], x)) * k,
        vec2f(dot(at.turn[u], y), dot(at.turn[v], y)) * k,
        weight,
        normalize(at.turn[u]) * turned,
        normalize(at.turn[v]) * -sign_v,
        abs(k) * vec2f(length(at.turn[u]), length(at.turn[v])),
        vec2i(at.cell[u], at.cell[v]) * vec2i(steps) * vec2i(vec2f(turned, sign_v)),
      );
    }
    fn taps_planar(input: SurfaceInput, at: Point, axis: i32, size: f32) -> Taps {
      return taps_one(tap_plane(input, at, axis, size, 1.0));
    }
    fn taps_triplanar(input: SurfaceInput, at: Point, size: f32, sharpness: f32) -> Taps {
      let n = abs(input.normal * at.turn);
      let w = pow(max(n / max(n.x, max(n.y, n.z)), vec3f(1e-4)), vec3f(sharpness));
      let share = w / (w.x + w.y + w.z);
      return Taps(tap_plane(input, at, 0, size, share.x), tap_plane(input, at, 1, size, share.y),
        tap_plane(input, at, 2, size, share.z));
    }

    fn tap_patch(tap: Tap, corner: vec2i, patches: f32, weight: f32, turning: f32) -> Tap {
      let r = noise_random(vec3i(corner, 0), 77u);
      let angle = (r.z * 2.0 - 1.0) * 3.14159265 * turning;
      let c = cos(angle);
      let s = sin(angle);
      let turn = mat2x2f(c, s, -s, c);
      // The corner in texture coordinates, relative to the whole repeats that uv leaves out.
      let local = vec2f(corner - tap.whole * i32(patches)) ;
      let center = vec2f(local.x + 0.5 * local.y, local.y) / patches;
      return Tap(turn * (tap.uv - center) + r.xy, turn * tap.dx, turn * tap.dy, weight,
        tap.along * c + tap.up * s, tap.up * c - tap.along * s, tap.rate, vec2i(0));
    }
    /** Hides the repetition of a texture: every corner of a triangle grid shows another part of it.
     * Heitz and Neyret 2018, with the weights of Mikkelsen 2022 instead of histograms. */
    fn taps_stochastic(laid: Taps, patches: f32, sharpness: f32, turning: f32) -> Taps {
      let tap = laid.a;
      let p = tap.uv * patches;
      let q = vec2f(p.x - 0.5 * p.y, p.y);
      let whole = tap.whole * i32(patches);
      let base = vec2i(floor(q)) + vec2i(whole.x - whole.y / 2, whole.y);
      let f = fract(q);
      let upper = f.x + f.y >= 1.0;
      let w = select(vec3f(1.0 - f.x - f.y, f.x, f.y), vec3f(f.x + f.y - 1.0, 1.0 - f.y, 1.0 - f.x), upper);
      let sharp = pow(max(w, vec3f(1e-4)), vec3f(sharpness));
      let share = sharp / (sharp.x + sharp.y + sharp.z);
      let moved = Tap(tap.uv, tap.dx, tap.dy, tap.weight, tap.along, tap.up, tap.rate,
        vec2i(tap.whole.x - tap.whole.y / 2, tap.whole.y));
      return Taps(
        tap_patch(moved, base + vec2i(select(0, 1, upper)), patches, share.x, turning),
        tap_patch(moved, base + vec2i(1, 0), patches, share.y, turning),
        tap_patch(moved, base + vec2i(0, 1), patches, share.z, turning));
    }

    /** Layer of a texture by its role: 0 base colour, 1 normal, 2 metallic and roughness,
     * 3 occlusion, 4 emissive, 5 height. -1 when the surface has none. */
    fn tap_layer(input: SurfaceInput, role: u32) -> i32 {
      let row = mapped_surfaces[input.surface];
      if (role < 4u) { return row.textures[role]; }
      return row.moreTextures[role - 4u];
    }
    fn taps_color(taps: Taps, layer: i32, missing: vec4f) -> vec4f {
      if (layer < 0) { return missing; }
      var sum = vec4f(0.0);
      if (taps.a.weight > 0.0) { sum += taps.a.weight * scene_color_texture(layer, taps.a.uv, taps.a.dx, taps.a.dy, missing); }
      if (taps.b.weight > 0.0) { sum += taps.b.weight * scene_color_texture(layer, taps.b.uv, taps.b.dx, taps.b.dy, missing); }
      if (taps.c.weight > 0.0) { sum += taps.c.weight * scene_color_texture(layer, taps.c.uv, taps.c.dx, taps.c.dy, missing); }
      return sum;
    }
    fn taps_data(taps: Taps, layer: i32, missing: vec4f) -> vec4f {
      if (layer < 0) { return missing; }
      var sum = vec4f(0.0);
      if (taps.a.weight > 0.0) { sum += taps.a.weight * scene_data_texture(layer, taps.a.uv, taps.a.dx, taps.a.dy, missing); }
      if (taps.b.weight > 0.0) { sum += taps.b.weight * scene_data_texture(layer, taps.b.uv, taps.b.dx, taps.b.dy, missing); }
      if (taps.c.weight > 0.0) { sum += taps.c.weight * scene_data_texture(layer, taps.c.uv, taps.c.dx, taps.c.dy, missing); }
      return sum;
    }
    fn tap_slope(tap: Tap, layer: i32) -> vec4f {
      if (tap.weight <= 0.0) { return vec4f(0.0); }
      let n = scene_data_texture(layer, tap.uv, tap.dx, tap.dy, vec4f(0.5, 0.5, 1.0, 1.0)).xyz * 2.0 - 1.0;
      // Toksvig 2004: a mip shortens normals that disagree. 0.004 is the rounding of 8 bits.
      let r = clamp(length(n) + 0.004, 0.3, 1.0);
      let tilt = -n.xy / max(n.z, 0.05);
      return tap.weight * vec4f(tap.along * tilt.x + tap.up * tilt.y, 2.0 * (1.0 - r) / r);
    }
    /** The normal map of the surface. Slopes add up in world space, so each projection keeps its
     * own tangent frame (Mikkelsen 2020). */
    fn taps_slope(input: SurfaceInput, taps: Taps) -> Slope {
      let layer = tap_layer(input, 1u);
      if (layer < 0) { return Slope(vec3f(0.0), 0.0); }
      let s = tap_slope(taps.a, layer) + tap_slope(taps.b, layer) + tap_slope(taps.c, layer);
      let k = mapped_surfaces[input.surface].normalScale;
      return Slope(s.xyz * k, s.w * k * k);
    }
    fn tap_field(tap: Tap, layer: i32, channel: i32) -> vec4f {
      if (tap.weight <= 0.0) { return vec4f(0.0); }
      // Forward differences over a texel, or over a pixel where that is larger.
      let texel = 1.0 / vec2f(textureDimensions(scene_data_textures, 0));
      let e = max(texel, max(abs(tap.dx), abs(tap.dy)));
      let one = vec4f(0.0);
      let c = scene_data_texture(layer, tap.uv, tap.dx, tap.dy, one)[channel];
      let u = scene_data_texture(layer, tap.uv + vec2f(e.x, 0.0), tap.dx, tap.dy, one)[channel];
      let v = scene_data_texture(layer, tap.uv - vec2f(0.0, e.y), tap.dx, tap.dy, one)[channel];
      let rise = vec2f(u - c, v - c) / e * tap.rate;
      return tap.weight * vec4f(tap.along * rise.x + tap.up * rise.y, c);
    }
    /** One channel of a data texture as a field with its gradient. */
    fn taps_field(taps: Taps, layer: i32, channel: i32, missing: f32) -> Field {
      if (layer < 0) { return field_constant(missing); }
      let s = tap_field(taps.a, layer, channel) + tap_field(taps.b, layer, channel)
        + tap_field(taps.c, layer, channel);
      return Field(s.w, s.xyz, 0.0);
    }

    /** Moves the texture to where the line of sight meets its height, depth metres below the
     * surface at height 0. Steps along the ray and a secant between the last two (Tatarchuk 2006). */
    fn taps_parallax(
      input: SurfaceInput, laid: Taps, depth: f32, steps: i32, pixel: f32,
    ) -> Taps {
      let layer = tap_layer(input, 5u);
      var tap = laid.a;
      // Relief smaller than a pixel cannot shift anything that is seen.
      let fade = smoothstep(1.0, 3.0, depth / pixel);
      if (layer < 0 || fade <= 0.0) { return laid; }
      let sight = normalize(input.position);
      let down = max(-dot(sight, input.normal), 0.15);
      let shift = vec2f(dot(sight, tap.along), -dot(sight, tap.up)) * tap.rate * (depth * fade / down);
      // A steep look passes few texels, a flat one many.
      let count = i32(ceil(mix(f32(steps), f32(steps) * 0.25, down)));
      let stride = 1.0 / f32(count);
      var last = 1.0;
      var place = 0.0;
      for (var i = 1; i <= count; i++) {
        let next = f32(i) * stride;
        let height = scene_data_texture(layer, tap.uv + shift * next, tap.dx, tap.dy, vec4f(1.0)).r;
        let gap = height - (1.0 - next);
        if (gap >= 0.0) {
          place = next - stride * gap / max(gap + last, 1e-5);
          break;
        }
        last = -gap;
        place = next;
      }
      tap.uv += shift * place;
      return Taps(tap, laid.b, laid.c);
    }
  `,
})
