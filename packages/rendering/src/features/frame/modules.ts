import type { Module } from '../../ir/types'
import { module, read, wgsl } from '../../ir/build'

/** Shader code that belongs to the shared textures: what their numbers mean, in one place. */
export const frameModules: readonly Module[] = [
  module('frame.motion', {
    description:
      'Unjittered current minus previous UV and a missing-correspondence flag, from clip xyw.',
    code: wgsl`
      fn frame_motion(now: vec3f, before: vec3f) -> vec3f {
        if (view.historyValid == 0u || now.z <= 0.0 || before.z <= 0.0) {
          return vec3f(0.0, 0.0, 1.0);
        }
        let movement = (now.xy / now.z - before.xy / before.z) * vec2f(0.5, -0.5);
        if (any(abs(movement) > vec2f(1.0))) { return vec3f(0.0, 0.0, 1.0); }
        return vec3f(movement, 0.0);
      }
    `,
  }),
  module('math.octahedral', {
    description: 'Stores a unit vector in two numbers.',
    code: wgsl`
      /** Maps a unit vector to [-1, 1]^2. */
      fn octahedral_encode(n: vec3f) -> vec2f {
        let p = n.xy / (abs(n.x) + abs(n.y) + abs(n.z));
        let folded = (1.0 - abs(p.yx)) * select(vec2f(-1.0), vec2f(1.0), p >= vec2f(0.0));
        return select(folded, p, n.z >= 0.0);
      }
      fn octahedral_decode(e: vec2f) -> vec3f {
        let z = 1.0 - abs(e.x) - abs(e.y);
        let t = max(-z, 0.0);
        return normalize(vec3f(e - select(vec2f(-t), vec2f(t), e >= vec2f(0.0)), z));
      }
    `,
  }),
  module('frame.position', {
    description: 'Turns UV and reversed depth into places in the world.',
    code: wgsl`
      /** Distance along the view direction, m. A depth of 0 lies about 1e9 near planes away. */
      fn frame_distance(depth: f32) -> f32 {
        if (view.projection[3][3] == 1.0) {
          return (view.projection[3][2] - depth) / view.projection[2][2];
        }
        return view.near / max(depth, 1e-9);
      }
      /** Unit direction from the camera through a point of the screen. */
      fn frame_ray(uv: vec2f) -> vec3f {
        if (view.projection[3][3] == 1.0) { return view.forward; }
        // The near plane has depth 1, and the camera is at the origin.
        let p = view.inverseViewProjection * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 1.0, 1.0);
        return normalize(p.xyz);
      }
      /** World position relative to the camera, m. */
      fn frame_position(uv: vec2f, depth: f32) -> vec3f {
        if (view.projection[3][3] == 1.0) {
          return (view.inverseViewProjection * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, depth, 1.0)).xyz;
        }
        let ray = frame_ray(uv);
        return ray * (frame_distance(depth) / dot(ray, view.forward));
      }
    `,
  }),
  /** Shadow maps and rays see facets, so the normal of a normal map would put points above or below
   * the surface that casts. */
  module('frame.facet', {
    description: 'Position and geometric normal of a pixel, from depth alone.',
    uses: ['frame.position'],
    reads: [read('scene.depth', { as: 'frame_scene_depth' })],
    code: wgsl`
    fn frame_point(texel: vec2i) -> vec3f {
      let size = vec2i(textureDimensions(frame_scene_depth, 0));
      let at = clamp(texel, vec2i(0), size - 1);
      let depth = textureLoad(frame_scene_depth, at, 0);
      return frame_position((vec2f(at) + 0.5) / vec2f(size), depth);
    }
    /** The step to the neighbour, on either side, that continues the surface better. */
    fn frame_step(texel: vec2i, p: vec3f, axis: vec2i) -> vec3f {
      let forth = frame_point(texel + axis) - p;
      let back = p - frame_point(texel - axis);
      // Reversed depth is linear on the screen over a plane, so the neighbours of the neighbours tell
      // on which side an edge lies.
      let size = vec2i(textureDimensions(frame_scene_depth, 0));
      var d: array<f32, 5>;
      for (var i = 0; i < 5; i++) {
        d[i] = textureLoad(frame_scene_depth, clamp(texel + axis * (i - 2), vec2i(0), size - 1), 0);
      }
      // There is nothing beyond the border of the picture to step to.
      if (any(texel + axis >= size)) { return back; }
      if (any(texel - axis < vec2i(0))) { return forth; }
      let ahead = abs(2.0 * d[3] - d[4] - d[2]);
      let behind = abs(2.0 * d[1] - d[0] - d[2]);
      return select(back, forth, ahead < behind);
    }
    /** Unit normal of the facet at p, or fallback where the pixel shows no whole facet. */
    fn frame_facet(texel: vec2i, p: vec3f, fallback: vec3f) -> vec3f {
      let right = frame_step(texel, p, vec2i(1, 0));
      let down = frame_step(texel, p, vec2i(0, 1));
      let n = cross(down, right);
      let size = length(n);
      if (size < 1e-12 || dot(n, fallback) < 0.2 * size) { return fallback; }
      return n / size;
    }
  `,
  }),
  module('gbuffer.codec', {
    description: 'Packs and unpacks the values of the G-buffer.',
    uses: ['math.octahedral'],
    code: wgsl`
      const MODEL_STANDARD: u32 = 0u;
      struct GBuffer {
        albedo: vec3f,
        occlusion: f32,
        normal: vec3f,
        roughness: f32,
        metallic: f32,
        model: u32,
        transmission: f32,
        wetness: f32,
        reactive: f32,
      }
      /** The value for gbuffer.normal. */
      fn gbuffer_pack_normal(normal: vec3f, roughness: f32, metallic: f32) -> vec4f {
        return vec4f(octahedral_encode(normal), roughness, metallic);
      }
      /** The value for gbuffer.material. */
      fn gbuffer_pack_material(model: u32, transmission: f32, wetness: f32, reactive: f32) -> vec4f {
        return vec4f(f32(model) / 255.0, transmission, wetness, reactive);
      }
      fn gbuffer_unpack(albedo: vec4f, normal: vec4f, material: vec4f) -> GBuffer {
        return GBuffer(
          albedo.rgb,
          albedo.a,
          octahedral_decode(normal.xy),
          normal.z,
          normal.w,
          u32(material.r * 255.0 + 0.5),
          material.g,
          material.b,
          material.a,
        );
      }
    `,
  }),
  module('gbuffer.surface', {
    description: 'Reads the surface that a pixel shows, after all decals.',
    uses: ['gbuffer.codec'],
    reads: [
      read('gbuffer.albedo', { as: 'gbuffer_albedo' }),
      read('gbuffer.normal', { as: 'gbuffer_normal' }),
      read('gbuffer.material', { as: 'gbuffer_material', optional: true }),
    ],
    code: wgsl`
      fn gbuffer_load(texel: vec2i) -> GBuffer {
        var material = vec4f(0.0);
        if (has_gbuffer_material) { material = textureLoad(gbuffer_material, texel, 0); }
        return gbuffer_unpack(
          textureLoad(gbuffer_albedo, texel, 0),
          textureLoad(gbuffer_normal, texel, 0),
          material,
        );
      }
    `,
  }),
]
