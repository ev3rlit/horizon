import { implementation } from '../../ir/compose'
import { extent, lifetime, module, pass, read, texture, wgsl, write } from '../../ir/build'
import { gradientKernel } from './noise'

const planes = [0, 7, 21, 33]
const width = 512
const periods = [64, 128, 256]

/** Place the lower and upper z plane of every slice side by side. The three
 * bands are 64, 256 and 1024 rows tall. No padding, filtering or mip levels. */
export const weatherBands = periods.map((period, i) => {
  const rows = (p: number) => (2 * planes.length * p * p) / width
  const first = periods.slice(0, i).reduce((n, p) => n + rows(p), 0)
  return { period, first, rows: rows(period), width, planes }
})
const last = weatherBands.at(-1)!

export function weatherGradients(shared = false) {
  return [
    implementation(
      'cached',
      { route: 'cache' },
      texture('cloud.gradients', {
        budget: 'cache',
        description: 'The lattice values at the corners of the default weather slices.',
        meaning: 'rgb unfiltered 24-bit unit fractions before remapping to signed gradients',
        format: 'rgba32float',
        size: extent.fixed(width, last.first + last.rows),
        lifetime: lifetime.persistent(shared ? 'world' : 'view'),
      }),
      pass.image('cloud.gradients', {
        cycle: 'cloud.noise',
        writes: [write('cloud.gradients', { as: 'gradient' })],
        program: {
          uses: ['cloud.lattice'],
          code: wgsl`
          fn kernel(id: vec3u) -> Out {
            let point = vec2i(id.xy);
            var period = 64;
            var row = 0;
            ${weatherBands
              .slice(1)
              .map((b) => `if (point.y >= ${b.first}) { period = ${b.period}; row = ${b.first}; }`)
              .join('\n')}
            let local = point - vec2i(0, row);
            let tile = local.x / period + (local.y / period) * (${width} / period);
            var slices = array<i32, ${planes.length}>(${planes.join(', ')});
            // The octave displaces z by 0.31, 0.62 or 1.24 cells.
            let z = slices[tile / 2] + select(0, 1, period == 256) + (tile & 1);
            let cell = vec3i(local % period, z);
            return Out(vec4f(lattice_hash(cell, period), 1.0));
          }
        `,
        },
      }),
      module('cloud.cachedGradient', {
        description: 'Samples the exact lattice at a weather octave, including periodic neighbours.',
        uses: ['cloud.lattice'],
        reads: [read('cloud.gradients', { as: 'weather_gradients' })],
        code: wgsl`
        fn weather_gradient(at: vec3f, period: i32, layer: f32) -> f32 {
          var slice = -1;
          ${planes.map((v, i) => `if (layer == ${v}.0) { slice = ${i}; }`).join('\n')}
          // A custom weather operator may request any other slice.
          if (slice < 0) { return lattice_gradient(at, period); }
          let row = select(${weatherBands[0].first}, select(${weatherBands[1].first}, ${weatherBands[2].first}, period == 256), period > 64);
          let column = 2 * slice * period;
          let origin = vec2i(column % ${width}, row + column / ${width} * period);
          ${gradientKernel(wgsl`textureLoad(weather_gradients, origin + vec2i(c.z * period, 0)
            + ((vec2i(base.xy) + c.xy) & vec2i(period - 1)), 0).rgb`).trimEnd()}
        }
      `,
      }),
    ),
    implementation(
      'direct',
      { route: 'direct' },
      module('cloud.cachedGradient', {
        description: 'Evaluate the same gradient when no residency is requested.',
        uses: ['cloud.lattice'],
        code: wgsl`
       fn weather_gradient(at:vec3f,period:i32,layer:f32)->f32 {
         return lattice_gradient(at,period);
       }
      `,
      }),
    ),
  ]
}

export function weatherSample(cache: boolean) {
  const at = 'vec3f(p.xy, (layer + 0.31 * k) / f32(period))'
  return cache ? `weather_gradient(${at}, period, layer)` : `lattice_gradient(${at}, period)`
}
