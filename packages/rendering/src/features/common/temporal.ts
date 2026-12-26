import { module, read, slot, wgsl } from '../../ir/build'
import type { Module, Slot } from '../../ir/types'

/** How frames that are averaged differ from each other. Whatever resolves `scene.color` over time
 * fills these slots; without it every frame has to be a finished picture, and they say so. */
export const temporalSlots: readonly Slot[] = [
  slot('temporal.phase', {
    description:
      'Number of this frame in a sequence of samples that are averaged over time. It is always 0 when nothing averages them, so that noise stands still instead of flickering. Add it to the seed of noise.',
    signature: 'fn temporal_phase() -> u32',
    fallback: 'return 0u;',
  }),
  slot('temporal.jitter', {
    description:
      'Distance in UV from a place of scene.resolved to the same place in the scene.* and gbuffer.* textures of this frame. Passes after the resolve add it before they read those.',
    signature: 'fn temporal_jitter() -> vec2f',
    fallback: 'return vec2f(0.0);',
    space: 'screen',
  }),
  slot('temporal.detail', {
    description:
      'Factor for the area over which textures are filtered. Below 1 when several frames add up to more than one sample per pixel.',
    signature: 'fn temporal_detail() -> f32',
    fallback: 'return 1.0;',
  }),
]

/** Colours for averaging over time. */
export const temporalColor: Module = module('temporal.color', {
  description: 'Compresses the range of colours, so that a single bright sample cannot rule a mean.',
  code: wgsl`
    /** Brings exposed luminance into [0, 1), as a display would (Karis 2014). */
    fn temporal_compress(color: vec3f, exposure: f32) -> vec3f {
      let c = max(color, vec3f(0.0)) * exposure;
      return c / (1.0 + max(c.r, max(c.g, c.b)));
    }
    /** Undoes temporal_compress. */
    fn temporal_expand(color: vec3f, exposure: f32) -> vec3f {
      let c = max(color, vec3f(0.0));
      return c / (max(1.0 - max(c.r, max(c.g, c.b)), 1e-5) * exposure);
    }
    /** Luma, orange and green. Its axes follow the colours of most pictures, so boxes fit tighter. */
    fn temporal_ycocg(c: vec3f) -> vec3f {
      return vec3f(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * (c.r - c.b),
        0.5 * c.g - 0.25 * (c.r + c.b));
    }
    fn temporal_rgb(c: vec3f) -> vec3f {
      let t = c.x - c.z;
      return vec3f(t + c.y, c.x + c.z, t - c.y);
    }
  `,
})

/** What the pixels around allow a history to be. */
export const temporalClip: Module = module('temporal.clip', {
  description: 'Statistics of the pixels around, and history moved into them.',
  code: wgsl`
    /** Start with neighbourhood_empty, add samples, then ask. */
    struct Neighbourhood {
      sum: vec4f,
      squares: vec4f,
      low: vec4f,
      high: vec4f,
      weight: f32,
    }
    fn neighbourhood_empty() -> Neighbourhood {
      return Neighbourhood(vec4f(0.0), vec4f(0.0), vec4f(1e30), vec4f(-1e30), 0.0);
    }
    fn neighbourhood_add(n: Neighbourhood, value: vec4f, weight: f32) -> Neighbourhood {
      return Neighbourhood(n.sum + value * weight, n.squares + value * value * weight,
        min(n.low, value), max(n.high, value), n.weight + weight);
    }
    fn neighbourhood_mean(n: Neighbourhood) -> vec4f {
      return n.sum / max(n.weight, 1e-6);
    }
    fn neighbourhood_deviation(n: Neighbourhood) -> vec4f {
      let mean = neighbourhood_mean(n);
      return sqrt(max(n.squares / max(n.weight, 1e-6) - mean * mean, vec4f(0.0)));
    }
    /** Share of the way from the middle of a box to a value at which it leaves the box, up to 1.
     * mix(middle, value, share) clips along the line, which keeps the hue better than clamping
     * each channel (Salvi 2016). */
    fn temporal_clip_share(value: vec4f, middle: vec4f, extent: vec4f) -> f32 {
      let away = abs(value - middle) / max(extent, vec4f(1e-6));
      return 1.0 / max(1.0, max(max(away.x, away.y), max(away.z, away.w)));
    }
    fn temporal_clip(value: vec4f, middle: vec4f, extent: vec4f) -> vec4f {
      return mix(middle, value, temporal_clip_share(value, middle, extent));
    }
  `,
})

/** Reads a history between its texels without blurring it a little more every frame. */
export const temporalSampling: Module = module('temporal.sampling', {
  description: 'Sharp filters for histories and samples.',
  code: wgsl`
    /** Lanczos kernel with two lobes, 1 at 0 and 0 from 2 on. */
    fn temporal_lanczos(x: f32) -> f32 {
      let a = abs(x);
      if (a >= 2.0) { return 0.0; }
      let p = 3.14159265 * max(a, 1e-3);
      return 2.0 * sin(p) * sin(0.5 * p) / (p * p);
    }
    /** Weights of the texels -1, 0, 1 and 2 for a place f between 0 and 1. They add up to 1. */
    fn temporal_weights(f: f32) -> vec4f {
      let w = vec4f(temporal_lanczos(1.0 + f), temporal_lanczos(f), temporal_lanczos(1.0 - f),
        temporal_lanczos(2.0 - f));
      return w / (w.x + w.y + w.z + w.w);
    }
    /** Samples mip 0 at a UV with 16 texels. The four nearest limit the result, so that edges do
     * not ring. size is the part of the texture that holds content, in texels. */
    fn temporal_sample(history: texture_2d<f32>, uv: vec2f, size: vec2f) -> vec4f {
      let at = uv * size - 0.5;
      let first = vec2i(floor(at));
      let last = vec2i(size) - 1;
      let x = temporal_weights(at.x - floor(at.x));
      let y = temporal_weights(at.y - floor(at.y));
      var sum = vec4f(0.0);
      var low = vec4f(1e30);
      var high = vec4f(-1e30);
      for (var j = 0; j < 4; j++) {
        for (var i = 0; i < 4; i++) {
          let c = textureLoad(history, clamp(first + vec2i(i, j) - 1, vec2i(0), last), 0);
          sum += c * (x[i] * y[j]);
          if ((i == 1 || i == 2) && (j == 1 || j == 2)) {
            low = min(low, c);
            high = max(high, c);
          }
        }
      }
      return clamp(sum, low, high);
    }
  `,
})

/** Where things that stand still were a frame ago. */
export const temporalReprojection: Module = module('temporal.reprojection', {
  description: 'Finds the place of a point of the world in the previous picture.',
  uses: ['frame.position'],
  code: wgsl`
    /** xy UV in the picture without jitter and z 1 / distance along the view, 1/m. A point behind
     * the camera has z <= 0. */
    fn temporal_project(matrix: mat4x4f, p: vec4f) -> vec3f {
      let q = matrix * p;
      let w = select(q.w, 1e-9, abs(q.w) < 1e-9);
      return vec3f(q.x / w * 0.5 + 0.5, 0.5 - q.y / w * 0.5, p.w / w);
    }
    /** What a pixel with reversed depth shows, relative to the camera. Without a surface it is a
     * direction, with w = 0. uv is that of the pixel in this frame, with its jitter. */
    fn temporal_point(uv: vec2f, depth: f32) -> vec4f {
      if (depth <= 0.0) { return vec4f(frame_ray(uv), 0.0); }
      return vec4f(frame_position(uv, depth), 1.0);
    }
    /** xy how far a point moved on screen because the camera did (current UV - previous UV), and
     * z 1 / its distance in the previous frame, 1/m. */
    fn temporal_camera_motion(p: vec4f) -> vec3f {
      let now = temporal_project(view.stableViewProjection, p);
      let before = temporal_project(view.previousViewProjection, p);
      return vec3f(now.xy - before.xy, before.z);
    }
  `,
})

/** Movement of whatever a pixel shows, from the G-buffer or from the camera. */
export const temporalMotion: Module = module('temporal.motion', {
  description: 'Movement of any pixel, also where no surface wrote it.',
  uses: ['temporal.reprojection'],
  reads: [
    read('scene.depth', { as: 'temporal_depth' }),
    read('gbuffer.motion', { as: 'temporal_moved', optional: true }),
  ],
  code: wgsl`
    struct Moving {
      /** Current UV - previous UV. */
      motion: vec2f,
      /** 1 / distance now, and in the previous frame if it stood still in the world, 1/m. */
      near: f32,
      before: f32,
      /** Length of its own movement across the view, as a share of its distance. It bounds how much
       * its distance may have changed as well. */
      own: f32,
    }
    /** Rendered texels of scene.depth. */
    fn temporal_extent() -> vec2f {
      return vec2f(textureDimensions(temporal_depth, 0)) * scale_temporal_depth;
    }
    /** The texel with the nearest surface among nine. Its movement carries the edge of the surface
     * along with its inside (Karis 2014). */
    fn temporal_nearest(texel: vec2i) -> vec2i {
      let last = vec2i(temporal_extent()) - 1;
      var found = clamp(texel, vec2i(0), last);
      var best = textureLoad(temporal_depth, found, 0);
      for (var i = 0; i < 9; i++) {
        if (i == 4) { continue; }
        let other = clamp(texel + vec2i(i % 3, i / 3) - 1, vec2i(0), last);
        let depth = textureLoad(temporal_depth, other, 0);
        if (depth > best) { best = depth; found = other; }
      }
      return found;
    }
    fn temporal_moving(texel: vec2i) -> Moving {
      let depth = textureLoad(temporal_depth, texel, 0);
      let uv = (vec2f(texel) + 0.5) / temporal_extent();
      let still = temporal_camera_motion(temporal_point(uv, depth));
      var motion = still.xy;
      if (has_temporal_moved && depth > 0.0) { motion = textureLoad(temporal_moved, texel, 0).xy; }
      let own = (motion - still.xy) * vec2f(view.outputSize.x / view.outputSize.y, 1.0);
      return Moving(motion, depth / view.near, still.z,
        length(own) * view.pixelAngle * view.renderSize.y);
    }
  `,
})

/** Whether a history shows the same thing. */
export const temporalValidity: Module = module('temporal.validity', {
  description: 'Finds histories that are outside of the picture or belong to another surface.',
  code: wgsl`
    /** 1 inside of the picture. */
    fn temporal_inside(uv: vec2f) -> f32 {
      return select(0.0, 1.0, all(uv >= vec2f(0.0)) && all(uv <= vec2f(1.0)));
    }
    /** 1 while what a history shows is no nearer than expected, and 0 when something stood in front
     * then. Both are 1 / distance, 1/m; tolerance is a share of the distance. */
    fn temporal_uncovered(expected: f32, found: f32, tolerance: f32) -> f32 {
      // expected 0 is the sky, in front of which everything is an obstacle.
      let gap = (found - expected) / max(found, 1e-9);
      return 1.0 - smoothstep(tolerance, 2.0 * tolerance, gap);
    }
    /** 1 while both distances belong to one surface, in either direction. */
    fn temporal_same(expected: f32, found: f32, tolerance: f32) -> f32 {
      let gap = abs(found - expected) / max(max(found, expected), 1e-9);
      return 1.0 - smoothstep(tolerance, 2.0 * tolerance, gap);
    }
  `,
})

/** Running means whose memory is limited. */
export const temporalAccumulation: Module = module('temporal.accumulation', {
  description: 'Adds samples to a mean.',
  code: wgsl`
    struct Accumulated {
      value: vec4f,
      /** Of all samples so far. Store it with the value. */
      weight: f32,
    }
    /** Adds value to the mean of a history. The first samples count equally; from limit on the oldest
     * ones fade. Scale the weight of the history down by how little it is to be trusted. */
    fn temporal_add(history: vec4f, history_weight: f32, value: vec4f, weight: f32, limit: f32)
      -> Accumulated {
      let total = max(history_weight + weight, 1e-6);
      return Accumulated(mix(history, value, weight / total), min(total, limit));
    }
  `,
})

/** Everything above. A feature lists it among its parts and names what it needs in \`uses\`. Several
 * features may bring it. */
export const temporalModules: readonly (Module | Slot)[] = [
  ...temporalSlots,
  temporalColor,
  temporalClip,
  temporalSampling,
  temporalReprojection,
  temporalMotion,
  temporalValidity,
  temporalAccumulation,
]
