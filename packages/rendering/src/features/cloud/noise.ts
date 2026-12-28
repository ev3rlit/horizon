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
import type { FeaturePart } from '../../ir/compose'

const mipCount = 5

/** The cached and procedural paths differ only in how they get a lattice value.
 * Keep the eight contributions in the same order in both shaders. */
export const gradientKernel = (sample: string) => wgsl`
  let p = at * f32(period);
  let base = floor(p);
  let f = p - base;
  let s = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  var sum = 0.0;
  for (var k = 0; k < 8; k++) {
    let c = vec3i(k & 1, (k >> 1) & 1, k >> 2);
    let w = mix(1.0 - s, s, vec3f(c));
    let g = ${sample} * 2.0 - 1.0;
    sum += dot(g, f - vec3f(c)) * w.x * w.y * w.z;
  }
  return sum;
`

/** Noise that repeats, for the shapes of clouds: `size` texels wide for shapes, half of that for
 * details, in two textures with mips that are made once. */
export const cloudNoise = (size: number, shared = false): readonly FeaturePart[] => {
  const textures = { shape: { edge: size }, detail: { edge: size / 2 } }
  return [
    cycle('cloud.noise', { update: update.once() }),
    module('cloud.lattice', {
      description: 'Noise on lattices that repeat after a whole number of cells.',
      code: wgsl`
        fn lattice_hash(cell: vec3i, period: i32) -> vec3f {
          // pcg3d, Jarzynski and Olano 2020.
          var v = vec3u(((cell % period) + period) % period) + vec3u(u32(period) * 37u, 11u, 59u);
          v = v * 1664525u + 1013904223u;
          v.x += v.y * v.z;
          v.y += v.z * v.x;
          v.z += v.x * v.y;
          v = v ^ (v >> vec3u(16u));
          v.x += v.y * v.z;
          v.y += v.z * v.x;
          v.z += v.x * v.y;
          return vec3f(v >> vec3u(8u)) / 16777216.0;
        }
        /** Perlin 2002 around 0, over a place in [0, 1). */
        fn lattice_gradient(at: vec3f, period: i32) -> f32 {
          ${gradientKernel('lattice_hash(vec3i(base) + c, period)').trimEnd()}
        }
        /** 1 at the points of a jittered lattice, falling to 0 away from them (Worley 1996). */
        fn lattice_puffs(at: vec3f, period: i32) -> f32 {
          let p = at * f32(period);
          let base = floor(p);
          var least = 4.0;
          for (var k = 0; k < 27; k++) {
            let c = vec3i(k % 3, (k / 3) % 3, k / 9) - 1;
            let away = vec3f(c) + lattice_hash(vec3i(base) + c, period) - (p - base);
            least = min(least, dot(away, away));
          }
          return 1.0 - saturate(sqrt(least));
        }
        fn lattice_puffs_fractal(at: vec3f, period: i32) -> f32 {
          return 0.625 * lattice_puffs(at, period) + 0.25 * lattice_puffs(at, period * 2)
            + 0.125 * lattice_puffs(at, period * 4);
        }
      `,
    }),
    texture('cloud.shape', {
      description: 'Large shapes: connected like smoke, with round tops like cauliflower.',
      format: 'r16float',
      shape: '3d',
      size: extent.fixed(size, size, size),
      mips: mipCount,
      lifetime: lifetime.persistent(shared ? 'world' : 'view'),
      meaning: 'noise from 0 to 1 whose values are spread evenly',
    }),
    texture('cloud.detail', {
      description: 'What erosion takes away from the edges.',
      format: 'rg16float',
      shape: '3d',
      size: extent.fixed(size / 2, size / 2, size / 2),
      mips: mipCount,
      lifetime: lifetime.persistent(shared ? 'world' : 'view'),
      meaning: 'r gaps between round puffs, g holes that leave thin wisps, from 0 to 1',
    }),
    pass.image('cloud.shape', {
      cycle: 'cloud.noise',
      writes: [write('cloud.shape', { as: 'noise', mip: 0 })],
      program: {
        uses: ['cloud.lattice'],
        code: wgsl`
          fn kernel(id: vec3u) -> Out {
            let at = (vec3f(id) + 0.5) / ${size}.0;
            var smoke = 0.0;
            var weight = 1.0;
            var period = 4;
            for (var i = 0; i < 5; i++) {
              smoke += weight * lattice_gradient(at, period);
              weight *= 0.55;
              period *= 2;
            }
            // Schneider 2015: puffs raise the lower limit of the smoke, which keeps it connected.
            let puffs = lattice_puffs_fractal(at, 4);
            let soft = saturate(0.5 + 0.75 * smoke);
            let both = mix(puffs, 1.0, soft);
            return Out(vec4f(saturate((both - 0.42) / 0.5)));
          }
        `,
      },
    }),
    pass.image('cloud.detail', {
      cycle: 'cloud.noise',
      writes: [write('cloud.detail', { as: 'noise', mip: 0 })],
      program: {
        uses: ['cloud.lattice'],
        code: wgsl`
          fn kernel(id: vec3u) -> Out {
            let at = (vec3f(id) + 0.5) / ${size / 2}.0;
            let gaps = 1.0 - lattice_puffs_fractal(at, 4);
            // The same kind of cells, drawn out by a flow.
            let flow = vec3f(lattice_gradient(at, 3), lattice_gradient(at + 0.37, 3),
              lattice_gradient(at + 0.71, 3));
            let wisps = lattice_puffs_fractal(fract(at + 0.16 * flow), 4);
            return Out(vec4f(saturate(gaps * 1.6 - 0.4), saturate(wisps * 1.6 - 0.2), 0.0, 1.0));
          }
        `,
      },
    }),
    ...Object.entries(textures).flatMap(([name, { edge }]) =>
      Array.from({ length: mipCount - 1 }, (_, i) =>
        pass.image(`cloud.${name}${i + 1}`, {
          cycle: 'cloud.noise',
          reads: [read(`cloud.${name}`, { as: 'finer', mip: i })],
          writes: [write(`cloud.${name}`, { as: 'noise', mip: i + 1 })],
          samplers: { smooth_: sampler() },
          program: wgsl`
            fn kernel(id: vec3u) -> Out {
              // The middle of a coarse texel is a corner of eight finer ones.
              return Out(textureSampleLevel(finer, smooth_, (vec3f(id) + 0.5) / ${(edge >> (i + 1)).toFixed(1)}, 0.0));
            }
          `,
        }),
      ),
    ),
  ]
}
