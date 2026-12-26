import { f32, input, module, uniformArray, wgsl } from '../../ir/build'
import { feature } from '../../ir/compose'
import { fail } from '../../ir/fault'
import { parameter } from '../../ir/feature'
import type { Feature } from '../../ir/types'
import { standingModule } from './spectral'
import { declareWaves, type SeaOptions, type WaveDeclaration } from './waves'

export const mostTrains = 64

/** Waves as a short sum of trochoidal wave trains (Gerstner 1802), chosen so that they have the
 * height of the spectrum. It needs no textures and no passes, and takes the place of
 * `spectralWaves`. Needs `waterSlots` and `waterHost`. */
export function gerstnerWaves(options: SeaOptions & Readonly<{ count?: number }>): Feature {
  const { count = 24, ...sea } = options
  if (!(Number.isInteger(count) && count >= 1 && count <= mostTrains))
    fail('waves', ['count'], `There can be 1 to ${mostTrains} wave trains`, { count }, 'validation')
  const declaration: WaveDeclaration = { ...declareWaves(sea), kind: 'trains', count }
  return feature(
    'waves.trains',
    {
      category: 'water',
      description: 'Waves of a spectrum as a few trains.',
      parameters: {
        declaration: parameter.text(JSON.stringify(declaration), 'The waves as data.'),
      },
    },
    standingModule,
    module('waves.trains', {
      description: 'The trains and how much of them shows.',
      uniforms: {
        /** Wave vector, amplitude, and phase at the camera now. */
        waves_trains: uniformArray('vec4f', count, input('waves.trains')),
        waves_height: f32(input('waves.height'), 'm'),
      },
      code: wgsl`
        const WAVES_TRAINS: i32 = ${count};
        /** Share of a wave that samples of a width still show. */
        fn waves_visible(k: vec2f, width: f32) -> f32 {
          return 1.0 - smoothstep(0.9, 2.6, length(k) * width);
        }
      `,
    }),
    module('waves.trainsDisplacement', {
      description: 'Adds up how the trains move the water.',
      fills: 'waves.displacement',
      uses: ['waves.trains', 'waves.standing'],
      uniforms: { waves_choppiness: f32(declaration.choppiness) },
      code: wgsl`
        fn waves_displacement(q: vec2f, width: f32, strength: f32, depth: f32) -> vec3f {
          var sum = vec3f(0.0);
          for (var i = 0; i < WAVES_TRAINS; i++) {
            let wave = u.waves_trains[i];
            let angle = dot(wave.xy, q) + wave.w;
            let size = wave.z * waves_visible(wave.xy, width);
            let side = -u.waves_choppiness * size * sin(angle) * normalize(wave.xy);
            sum += vec3f(side.x, size * cos(angle), side.y);
          }
          return sum * (strength * waves_standing(u.waves_height * strength, depth));
        }
      `,
    }),
    module('waves.trainsDetail', {
      description: 'Adds up the slopes of the trains.',
      fills: 'waves.detail',
      uses: ['waves.types', 'waves.trains', 'waves.standing'],
      uniforms: {
        waves_squeeze: f32(declaration.choppiness),
        waves_rest: f32(input('waves.rest')),
        waves_threshold: f32(input('waves.threshold')),
      },
      code: wgsl`
        fn waves_detail(q: vec2f, dx: vec2f, dy: vec2f, strength: f32, depth: f32) -> WaveDetail {
          let share = strength * waves_standing(u.waves_height * strength, depth);
          var sum = WaveDetail(vec2f(0.0), vec3f(0.0), u.waves_rest * strength * strength, 0.0);
          for (var i = 0; i < WAVES_TRAINS; i++) {
            let wave = u.waves_trains[i];
            let k = wave.xy;
            let angle = dot(k, q) + wave.w;
            let whole = wave.z * share;
            // Waves fade by how far apart the samples are along them.
            let size = whole * waves_visible(vec2f(dot(k, dx), dot(k, dy)), 1.0);
            sum.gradient -= k * (size * sin(angle));
            let d = normalize(k);
            sum.stretch -= vec3f(d * k, d.x * k.y) * (u.waves_squeeze * size * cos(angle));
            sum.variance += 0.5 * dot(k, k) * (whole * whole - size * size);
          }
          let area = (1.0 + sum.stretch.x) * (1.0 + sum.stretch.y) - sum.stretch.z * sum.stretch.z;
          sum.foam = saturate((u.waves_threshold - area) / max(0.4 * (1.0 - u.waves_threshold), 0.02));
          return sum;
        }
      `,
    }),
  )
}
