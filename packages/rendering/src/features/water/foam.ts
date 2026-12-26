import {
  cycle,
  extent,
  lifetime,
  module,
  pass,
  read,
  sampler,
  texture,
  update,
  wgsl,
  write,
} from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'

/** Breaks foam up into patches, strands and bubbles where a pixel is small enough to show them. Its
 * mean stays the amount of foam, so distance changes nothing. Fills `water.foamCover`. */
export const foamPattern = defineFeature({
  id: 'water.foamPattern',
  category: 'water',
  description: 'Shape of foam: cells between strands, in several sizes.',
  parameters: {
    size: parameter.choice(
      8,
      [2, 4, 8, 16, 32],
      'Metres after which the coarse pattern repeats. Its largest cells are a sixth of that.',
    ),
    resolution: parameter.choice(512, [256, 512, 1024], 'Texels along it.'),
    softness: parameter.number(0.22, 'Width of the edges of foam, as a share of the pattern.', {
      minimum: 0.01,
      maximum: 1,
    }),
  },
  build: ({ size, resolution, softness }) => {
    const levels = Math.log2(resolution) - 2
    return [
      texture('water.foamPattern', {
        description: 'Where foam goes first (0) and last (1).',
        format: 'r8unorm',
        size: extent.fixed(resolution, resolution),
        mips: levels,
        lifetime: lifetime.persistent(),
      }),
      cycle('water.foamPattern', { update: update.once() }),
      pass.image('water.foamPattern', {
        description: 'Draws cells whose walls are the last foam to go.',
        cycle: 'water.foamPattern',
        writes: [write('water.foamPattern', { as: 'pattern', mip: 0 })],
        program: wgsl`
          fn random(cell: vec2i, seed: i32) -> vec2f {
            var v = vec3u(vec3i(cell, seed) + 4096) * 1664525u + 1013904223u;
            v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
            v = v ^ (v >> vec3u(16u));
            v.x += v.y * v.z; v.y += v.z * v.x;
            return vec2f(v.xy >> vec2u(8u)) / 16777216.0;
          }
          /** Distance to the wall between the two nearest points, in cells. */
          fn wall(at: vec2f, count: i32, seed: i32) -> f32 {
            let cell = vec2i(floor(at));
            var first = 9.0;
            var second = 9.0;
            for (var j = -1; j <= 1; j++) {
              for (var i = -1; i <= 1; i++) {
                let c = cell + vec2i(i, j);
                let r = random((c + count) % count, seed);
                let d = length(vec2f(c) + r - at);
                if (d < first) { second = first; first = d; } else { second = min(second, d); }
              }
            }
            return second - first;
          }
          fn wave(at: vec2f, count: i32, seed: i32) -> f32 {
            let cell = vec2i(floor(at));
            let f = at - floor(at);
            let w = f * f * (3.0 - 2.0 * f);
            var sum = 0.0;
            for (var k = 0; k < 4; k++) {
              let c = vec2i(k & 1, k >> 1);
              let share = mix(1.0 - w, w, vec2f(c));
              sum += random((cell + c + count) % count, seed).x * share.x * share.y;
            }
            return sum;
          }
          fn kernel(id: vec3u) -> Out {
            let uv = (vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy);
            // Bent cells look like strands that drift, not like a net.
            let bend = vec2f(wave(uv * 12.0, 12, 1), wave(uv * 12.0, 12, 2)) - 0.5
              + 0.5 * (vec2f(wave(uv * 31.0, 31, 3), wave(uv * 31.0, 31, 4)) - 0.5);
            let at = uv + bend * 0.07;
            let big = wall(at * 6.0, 6, 5);
            let middle = wall(at * 17.0, 17, 6);
            let fine = wall(uv * 59.0 + bend, 59, 7);
            let clumps = wave(uv * 5.0, 5, 8) * 0.6 + wave(uv * 11.0, 11, 9) * 0.4;
            let raw = 0.36 * sqrt(big) + 0.3 * sqrt(middle) + 0.14 * sqrt(fine)
              + 0.5 * (clumps - 0.5) + 0.02;
            // As even as possible between 0 and 1, so that a threshold covers as much as it says.
            let x = (raw - 0.40) / 0.125;
            return Out(vec4f(1.0 / (1.0 + exp(-1.7 * x))));
          }
        `,
      }),
      ...Array.from({ length: levels - 1 }, (_, i) =>
        pass.image(`water.foamPattern${i + 1}`, {
          description: 'Means of larger squares.',
          cycle: 'water.foamPattern',
          reads: [read('water.foamPattern', { as: 'finer', mip: i })],
          writes: [write('water.foamPattern', { as: 'pattern', mip: i + 1 })],
          program: wgsl`
            fn kernel(id: vec3u) -> Out {
              let p = id.xy * 2u;
              return Out(0.25 * (textureLoad(finer, p, 0) + textureLoad(finer, p + vec2u(1u, 0u), 0)
                + textureLoad(finer, p + vec2u(0u, 1u), 0) + textureLoad(finer, p + 1u, 0)));
            }
          `,
        }),
      ),
      module('water.foamPattern', {
        description: 'Cuts foam out of its pattern.',
        fills: 'water.foamCover',
        reads: [read('water.foamPattern', { as: 'foam_pattern' })],
        samplers: { foam_tiled: sampler({ address: 'repeat' }) },
        code: wgsl`
          fn water_foam_cover(q: vec2f, amount: f32, width: f32) -> f32 {
            if (amount <= 0.001) { return 0.0; }
            if (amount >= 0.999) { return 1.0; }
            let texel = width * ${(resolution / size).toFixed(3)};
            // Too far to see any of it.
            let shown = 1.0 - smoothstep(${(resolution / 48).toFixed(3)}, ${(resolution / 12).toFixed(3)}, texel);
            if (shown <= 0.0) { return amount; }
            let level = log2(max(texel, 1.0));
            // Both patterns repeat within the cells of 1024 m that places are counted in.
            let at = view.origin.xz + q;
            let coarse = textureSampleLevel(foam_pattern, foam_tiled, at * ${(1 / size).toFixed(6)}, level).r;
            let turned = vec2f(3.0 * at.x + 4.0 * at.y, 3.0 * at.y - 4.0 * at.x) * ${(1 / (2 * size)).toFixed(8)};
            let other = textureSampleLevel(foam_pattern, foam_tiled, turned, level + ${Math.log2(2.5).toFixed(4)}).r;
            let place = mix(coarse, other, 0.45);
            // The mean of two even numbers lies in the middle more often: this evens it out again.
            let even = saturate(0.5 + (place - 0.5) * 1.32);
            let soft = ${softness.toFixed(4)} + 0.5 * saturate(texel / ${(resolution / 16).toFixed(3)});
            let cut = saturate((amount * (1.0 + soft) - even) / soft);
            return mix(amount, cut, shown);
          }
        `,
      }),
    ]
  },
})
