import {
  cycle,
  debugView,
  extent,
  f32,
  input,
  lifetime,
  module,
  pass,
  read,
  sampler,
  texture,
  uniformArray,
  update,
  wgsl,
  write,
} from '../../ir/build'
import { feature } from '../../ir/compose'
import { fail } from '../../ir/fault'
import { parameter } from '../../ir/feature'
import type { Feature, Module } from '../../ir/types'
import { fourierTransform } from './fourier'
import { declareWaves, runUp, type SpectralOptions, type WaveDeclaration } from './waves'

export const mostCascades = 4

/** What cascades and trains share: how waves shrink where the water is shallow. */
export const standingModule: Module = module('waves.standing', {
  description: 'Height of waves that stands in water of a depth.',
  code: wgsl`
    /** Share of waves with a significant height that is left in a depth, m. */
    fn waves_standing(height: f32, depth: f32) -> f32 {
      if (height < 1e-6 || depth > 20.0 * height) { return 1.0; }
      let x = 0.6 * max(depth + ${runUp} * height, 0.0) / height;
      return x / sqrt(sqrt(1.0 + x * x * x * x));
    }
  `,
})

/** Waves of a whole spectrum by Fourier transforms (Tessendorf 2001, Horvath 2015): several squares
 * of water that repeat, each with its own range of lengths. Fills `waves.displacement` and
 * `waves.detail`. Needs `waterSlots` and `waterHost`. */
export function spectralWaves(options: SpectralOptions): Feature {
  const { count = 4, resolution = 256, largest = null, smallest = 5 } = options.spectral ?? {}
  if (![64, 128, 256, 512].includes(resolution) || !(count >= 1 && count <= mostCascades))
    fail(
      'waves',
      ['spectral'],
      `Cascades need a resolution of 64, 128, 256 or 512, and there are 1 to ${mostCascades}`,
      { resolution, count },
      'validation',
    )
  const declaration: WaveDeclaration = {
    ...declareWaves(options),
    ...{ kind: 'spectral', count, resolution, largest, smallest },
  }
  const levels = Math.log2(resolution) + 1
  const square = { shape: '2d-array', size: extent.fixed(resolution, resolution, count) } as const
  const { choppiness, foam } = declaration
  const targets = ['displacement', 'slopes', 'foam'] as const
  return feature(
    'waves.spectral',
    {
      category: 'water',
      description: 'Waves of a spectrum of wind and swell, by Fourier transforms.',
      parameters: {
        declaration: parameter.text(JSON.stringify(declaration), 'The waves as data.'),
      },
    },
    texture('waves.start', {
      ...square,
      description: 'Every wave at time 0.',
      format: 'rgba32float',
      lifetime: lifetime.external('world'),
      meaning: 'xy complex amplitude, m; z turns per hour; w 1 / wave number, m/rad',
    }),
    cycle('waves.start', { update: update.onChange('waves.version') }),
    pass.host('waves.start', {
      description: 'Uploads the waves when the wind changes.',
      operation: 'waves.start',
      writes: [write('waves.start')],
    }),
    ...['spectrum0', 'spectrum1'].map((name) =>
      texture(`waves.${name}`, {
        ...square,
        description: 'Waves of this moment, two pairs of signals before the transform.',
        format: 'rgba32float',
      }),
    ),
    texture('waves.displacement', {
      ...square,
      description: 'Where the waves carry the water.',
      format: 'rgba16float',
      mips: levels,
      lifetime: lifetime.frame(),
      meaning: 'xyz way, m; w change of x along z',
    }),
    texture('waves.slopes', {
      ...square,
      description: 'Shape of the waves.',
      format: 'rgba16float',
      mips: levels,
      lifetime: lifetime.frame(),
      meaning: 'xy rise along x and z; z change of x along x, w of z along z',
    }),
    texture('waves.foam', {
      ...square,
      description: 'Foam, and the square of the slopes, from which its mips tell the variance.',
      format: 'rg16float',
      mips: levels,
      lifetime: lifetime.frame(),
      meaning: 'x share under foam, y square of the slope',
    }),
    texture('waves.foamed', {
      ...square,
      description: 'Foam of the last frame, which fades.',
      format: 'r16float',
      lifetime: lifetime.history(1),
    }),
    pass.image('waves.evolve', {
      description: 'Turns every wave by the time that has passed.',
      reads: [read('waves.start', { as: 'start' })],
      writes: [write('waves.spectrum0', { as: 'first' }), write('waves.spectrum1', { as: 'second' })],
      uniforms: {
        part: f32(input('waves.time')),
        choppiness: f32(choppiness),
        tiles: uniformArray('vec4f', mostCascades, input('waves.tiles')),
      },
      program: wgsl`
        fn kernel(id: vec3u) -> Out {
          let own = textureLoad(start, id.xy, id.z, 0);
          if (own.w == 0.0) { return Out(vec4f(0.0), vec4f(0.0)); }
          let back = (vec2u(${resolution}u) - id.xy) % ${resolution}u;
          let other = textureLoad(start, back, id.z, 0).xy;
          let angle = 6.28318531 * fract(own.z * u.part);
          let c = cos(angle);
          let s = sin(angle);
          let h = vec2f((own.x + other.x) * c + (own.y + other.y) * s,
            (own.y - other.y) * c - (own.x - other.x) * s);
          let ih = vec2f(-h.y, h.x);
          let n = vec2f(id.xy) - select(vec2f(0.0), vec2f(${resolution}.0), id.xy >= vec2u(${resolution / 2}u));
          let turn = u.tiles[id.z].xy;
          // Of unit length.
          let d = normalize(vec2f(n.x * turn.x - n.y * turn.y, n.x * turn.y + n.y * turn.x));
          let k = d / own.w;
          let l = u.choppiness;
          return Out(
            // Each pair is a + i b, whose sums are the real signals a and b.
            vec4f(ih * (l * d.x + 1.0), ih * (l * (d.y - d.x * k.y))),
            vec4f(ih * k.x - h * k.y, -l * (h * (d.x * k.x) + ih * (d.y * k.y))));
        }
      `,
    }),
    ...fourierTransform({
      ...{ id: 'waves.sum', size: resolution, layers: count },
      from: ['waves.spectrum0', 'waves.spectrum1'],
      to: [
        { id: 'waves.displacement', value: 'sums[0]' },
        { id: 'waves.slopes', value: 'sums[1]' },
      ],
    }),
    pass.image('waves.foam', {
      description: 'Adds foam where crests press the water together, and lets the old fade.',
      reads: [
        read('waves.displacement', { as: 'moved', mip: 0 }),
        read('waves.slopes', { as: 'slopes', mip: 0 }),
        read('waves.foamed', { as: 'before', previous: 1 }),
      ],
      writes: [write('waves.foamed', { as: 'kept' }), write('waves.foam', { as: 'foam', mip: 0 })],
      uniforms: {
        decay: f32(foam.decay, 's'),
        places: uniformArray('vec4f', mostCascades, input('waves.places')),
      },
      program: wgsl`
        fn kernel(id: vec3u) -> Out {
          let shape = textureLoad(slopes, id.xy, id.z, 0);
          let twist = textureLoad(moved, id.xy, id.z, 0).w;
          let area = (1.0 + shape.z) * (1.0 + shape.w) - twist * twist;
          let threshold = u.places[id.z].w;
          var foam = saturate((threshold - area) / max(0.4 * (1.0 - threshold), 0.02));
          if (valid_before) {
            foam = max(foam, textureLoad(before, id.xy, id.z, 0).x * exp(-view.delta / max(u.decay, 1e-3)));
          }
          return Out(vec4f(foam), vec4f(foam, dot(shape.xy, shape.xy), 0.0, 0.0));
        }
      `,
    }),
    ...Array.from({ length: levels - 1 }, (_, i) =>
      pass.image(`waves.mip${i + 1}`, {
        description: 'Means of larger squares.',
        reads: targets.map((name) => read(`waves.${name}`, { as: `finer_${name}`, mip: i })),
        writes: targets.map((name) => write(`waves.${name}`, { as: name, mip: i + 1 })),
        program: wgsl`
          fn kernel(id: vec3u) -> Out {
            let p = id.xy * 2u;
            var sums: array<vec4f, 3>;
            for (var k = 0u; k < 4u; k++) {
              let at = p + vec2u(k & 1u, k >> 1u);
              ${targets.map((name, t) => `sums[${t}] += 0.25 * textureLoad(finer_${name}, at, id.z, 0);`).join('\n')}
            }
            return Out(sums[0], sums[1], sums[2]);
          }
        `,
      }),
    ),
    standingModule,
    module('waves.tiles', {
      description: 'Finds places in the squares.',
      uniforms: {
        waves_tiles: uniformArray('vec4f', mostCascades, input('waves.tiles')),
        waves_places: uniformArray('vec4f', mostCascades, input('waves.places')),
      },
      code: wgsl`
        const WAVES_CASCADES: i32 = ${count};
        /** Turns a way on the water into shares of a square. */
        fn waves_across(way: vec2f, cascade: i32) -> vec2f {
          let tile = u.waves_tiles[cascade];
          return vec2f(tile.x * way.x + tile.y * way.y, tile.x * way.y - tile.y * way.x) * tile.z;
        }
        fn waves_uv(q: vec2f, cascade: i32) -> vec2f {
          return waves_across(q, cascade) + u.waves_places[cascade].xy + ${0.5 / resolution};
        }
      `,
    }),
    module('waves.spectralDisplacement', {
      description: 'Adds up what the squares say about movement.',
      fills: 'waves.displacement',
      uses: ['waves.tiles', 'waves.standing'],
      reads: [read('waves.displacement', { as: 'waves_moved' })],
      samplers: { waves_moved_tiled: sampler({ address: 'repeat' }) },
      code: wgsl`
        fn waves_displacement(q: vec2f, width: f32, strength: f32, depth: f32) -> vec3f {
          var sum = vec3f(0.0);
          for (var i = 0; i < WAVES_CASCADES; i++) {
            let texels = width * u.waves_tiles[i].z * ${resolution}.0;
            // From here on a square is even.
            if (texels > ${resolution / 4}.0) { continue; }
            let share = strength * waves_standing(u.waves_places[i].z * strength, depth);
            sum += share * textureSampleLevel(waves_moved, waves_moved_tiled, waves_uv(q, i), i,
              log2(max(texels, 1.0))).xyz;
          }
          return sum;
        }
      `,
    }),
    module('waves.spectralDetail', {
      description: 'Adds up what the squares say about slopes and foam.',
      fills: 'waves.detail',
      uses: ['waves.types', 'waves.tiles', 'waves.standing'],
      reads: [
        read('waves.displacement', { as: 'waves_twist' }),
        read('waves.slopes', { as: 'waves_slopes' }),
        read('waves.foam', { as: 'waves_foam' }),
      ],
      samplers: { waves_tiled: sampler({ address: 'repeat', anisotropy: 8 }) },
      uniforms: { waves_rest: f32(input('waves.rest')) },
      code: wgsl`
        fn waves_detail(q: vec2f, dx: vec2f, dy: vec2f, strength: f32, depth: f32) -> WaveDetail {
          var sum = WaveDetail(vec2f(0.0), vec3f(0.0), u.waves_rest * strength * strength, 0.0);
          var clear_ = 1.0;
          for (var i = 0; i < WAVES_CASCADES; i++) {
            let share = strength * waves_standing(u.waves_places[i].z * strength, depth);
            let uv = waves_uv(q, i);
            let a = waves_across(dx, i);
            let b = waves_across(dy, i);
            let shape = textureSampleGrad(waves_slopes, waves_tiled, uv, i, a, b);
            let foam = textureSampleGrad(waves_foam, waves_tiled, uv, i, a, b).xy;
            let twist = textureSampleGrad(waves_twist, waves_tiled, uv, i, a, b).w;
            sum.gradient += share * shape.xy;
            sum.stretch += share * vec3f(shape.zw, twist);
            sum.variance += share * share * max(foam.y - dot(shape.xy, shape.xy), 0.0);
            clear_ *= 1.0 - saturate(foam.x * share);
          }
          sum.foam = 1.0 - clear_;
          return sum;
        }
      `,
    }),
    debugView('waves.height', {
      description: 'Height of the longest waves, grey at rest and 4 m from black to white.',
      resource: 'waves.displacement',
      layer: 0,
      show: 'vec3f(0.5 + value.y * 0.25)',
    }),
    debugView('waves.foam', {
      description: 'Foam on the square of the longest waves.',
      resource: 'waves.foam',
      layer: 0,
      show: 'vec3f(value.x)',
    }),
  )
}
