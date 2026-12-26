import type { ListPart } from '../common/culling'
import { extent, lifetime, module, pass, read, texture, wgsl, write } from '../../ir/build'

/** Enough for a view of 16384 pixels. Passes for levels that a view does not have are skipped. */
const levels = 14

/** Builds `geometry.pyramid` from the occluders of this frame: each texel keeps the farthest depth
 * of the pixels below it, so that nothing it hides can be seen anywhere in them. */
export const depthPyramid = (): readonly ListPart[] => [
  texture('geometry.pyramid', {
    description: 'Farthest depth of ever larger parts of the view.',
    format: 'r32float',
    size: extent.render(1, 2),
    mips: 'full',
    lifetime: lifetime.history(1),
    meaning: 'reversed depth: 1 at the near plane, 0 at infinity',
  }),
  pass.image('geometry.pyramid0', {
    reads: [read('scene.depth', { as: 'depth', stage: 'occluder' })],
    writes: [write('geometry.pyramid', { as: 'farthest', mip: 0 })],
    // The first level always covers the whole view, also when a lever renders less than the
    // texture holds or its size is odd. A texel then reaches over up to three pixels.
    program: wgsl`
      fn kernel(id: vec3u) -> Out {
        let size = u.target_size.xy;
        let pixels = vec2u(round(vec2f(textureDimensions(depth, 0)) * scale_depth));
        let first = id.xy * pixels / size;
        let end = min(((id.xy + 1u) * pixels + size - 1u) / size, pixels);
        var least = 1.0;
        for (var y = first.y; y < end.y; y++) {
          for (var x = first.x; x < end.x; x++) {
            least = min(least, textureLoad(depth, vec2i(vec2u(x, y)), 0));
          }
        }
        return Out(vec4f(least));
      }
    `,
  }),
  ...Array.from({ length: levels - 1 }, (_, i) =>
    pass.image(`geometry.pyramid${i + 1}`, {
      reads: [read('geometry.pyramid', { as: 'finer', mip: i })],
      writes: [write('geometry.pyramid', { as: 'farthest', mip: i + 1 })],
      program: wgsl`
        fn kernel(id: vec3u) -> Out {
          let size = textureDimensions(finer, 0);
          let first = id.xy * 2u;
          // Sizes are halved downwards, so the last texel also takes the odd row or column.
          let last = select(
            min(first + 1u, size - 1u), size - 1u, id.xy + 1u == max(size / 2u, vec2u(1u)));
          var least = 1.0;
          for (var y = first.y; y <= last.y; y++) {
            for (var x = first.x; x <= last.x; x++) {
              least = min(least, textureLoad(finer, vec2i(vec2u(x, y)), 0).r);
            }
          }
          return Out(vec4f(least));
        }
      `,
    }),
  ),
  module('geometry.footprint', {
    description: 'Finds which part of a depth pyramid some bounds cover.',
    code: wgsl`
      struct Footprint {
        /** Texels of the first pyramid level, both included. */
        low: vec2u,
        high: vec2u,
        /** Greatest depth of the bounds, or 2 when they may reach behind the camera. */
        nearest: f32,
      }
      /** Projects a box. size is that of the first pyramid level. */
      fn footprint_of(c: vec3f, e: vec3f, matrix: mat4x4f, size: vec2u) -> Footprint {
        var low = vec2f(1e9);
        var high = vec2f(-1e9);
        var nearest = 0.0;
        for (var i = 0u; i < 8u; i++) {
          let side = vec3f(vec3u(i & 1u, (i >> 1u) & 1u, i >> 2u)) * 2.0 - 1.0;
          let clip = matrix * vec4f(c + e * side, 1.0);
          if (clip.w <= view.near * 1.001) { return Footprint(vec2u(0u), vec2u(0u), 2.0); }
          let p = clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5;
          low = min(low, p);
          high = max(high, p);
          nearest = max(nearest, clip.z / clip.w);
        }
        let most = vec2f(size) - 1.0;
        // The slack covers what rounding may move an edge.
        return Footprint(
          vec2u(clamp(floor(low * vec2f(size) - 0.01), vec2f(0.0), most)),
          vec2u(clamp(floor(high * vec2f(size) + 0.01), vec2f(0.0), most)),
          nearest * 1.00001,
        );
      }
      /** The level where the footprint lies in at most 2 x 2 texels. */
      fn footprint_level(f: Footprint) -> u32 {
        for (var level = 0u; level < ${levels - 1}u; level++) {
          let apart = (f.high >> vec2u(level)) - (f.low >> vec2u(level));
          if (max(apart.x, apart.y) <= 1u) { return level; }
        }
        return ${levels - 1}u;
      }
    `,
  }),
]

/** WGSL for `fn <name>(f: Footprint) -> bool`, which tells whether the depth pyramid that is bound
 * as `bound` hides everything in a footprint. */
export const hiddenBy = (name: string, bound: string): string => wgsl`
  fn ${name}(f: Footprint) -> bool {
    if (f.nearest > 1.0) { return false; }
    let level = min(footprint_level(f), textureNumLevels(${bound}) - 1u);
    let most = textureDimensions(${bound}, level) - 1u;
    let low = vec2i(min(f.low >> vec2u(level), most));
    let high = vec2i(min(f.high >> vec2u(level), most));
    let l = i32(level);
    let farthest = min(
      min(textureLoad(${bound}, low, l).r, textureLoad(${bound}, high, l).r),
      min(textureLoad(${bound}, vec2i(low.x, high.y), l).r, textureLoad(${bound}, vec2i(high.x, low.y), l).r),
    );
    return f.nearest < farthest;
  }
`
