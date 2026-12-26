import {
  debugView,
  extent,
  f32,
  input,
  lifetime,
  module,
  pass,
  read,
  slot,
  texture,
  wgsl,
  write,
} from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'
import { exposureSlot, previousExposureSlot } from '../common/display'

/** Cells of the picture. Each has four quarters, and each quarter is the mean of 16 pixels. */
const grid = [64, 36] as const
const bins = 128
/** log2 of cd/m^2 that the first and the last bin stand for. */
const [darkest, brightest] = [-12, 20]

/** Exposes the picture like a camera that meters: from a histogram of its luminance, without the
 * darkest and brightest parts, and with the delay of an eye. It fills `exposure.factor`. */
export const autoExposure = defineFeature({
  id: 'exposure.auto',
  category: 'post',
  description: 'Follows the brightness of the picture.',
  parameters: {
    compensation: parameter.number(0, 'Makes the picture brighter than metered.', {
      ...{ minimum: -16, maximum: 16 },
      unit: 'EV',
    }),
    minimum: parameter.number(-6, 'Darkest scene that it adapts to.', {
      ...{ minimum: -16, maximum: 24 },
      unit: 'EV100',
    }),
    maximum: parameter.number(18, 'Brightest scene that it adapts to.', {
      ...{ minimum: -16, maximum: 24 },
      unit: 'EV100',
    }),
    low: parameter.number(0.1, 'Share of the picture, from the darkest on, that does not count.', {
      minimum: 0,
      maximum: 0.95,
    }),
    high: parameter.number(0.9, 'Share of the picture from which on brighter parts do not count.', {
      minimum: 0.05,
      maximum: 1,
    }),
    brighten: parameter.number(3, 'Speed at which it adapts to a brighter scene.', {
      ...{ minimum: 0, maximum: 100 },
      unit: '1/s',
    }),
    darken: parameter.number(1, 'Speed at which it adapts to a darker scene.', {
      ...{ minimum: 0, maximum: 100 },
      unit: '1/s',
    }),
  },
  build: ({ compensation, minimum, maximum, low, high, brighten, darken }) => [
    exposureSlot,
    previousExposureSlot,
    slot('exposure.weight', {
      description: 'How much a place of the picture counts, by its UV.',
      signature: 'fn exposure_weight(uv: vec2f) -> f32',
      fallback: 'return 1.0;',
      space: 'screen',
    }),
    texture('exposure.grid', {
      description: 'Luminance of the picture in cells.',
      format: 'rgba16float',
      size: extent.fixed(...grid),
      meaning: `log2 of cd/m^2 of the four quarters of a cell, ${darkest - 1} for black`,
    }),
    texture('exposure.histogram', {
      description: 'One histogram for each row of cells. A texel holds four bins.',
      format: 'rgba32float',
      size: extent.fixed(bins / 4, grid[1]),
      meaning: 'weight of the quarters in each bin',
    }),
    texture('exposure.state', {
      description: 'What the meter found.',
      format: 'rgba32float',
      size: extent.fixed(1, 1),
      lifetime: lifetime.history(1),
      meaning: 'x adapted EV100, y metered EV100, z exposure',
    }),
    pass.image('exposure.grid', {
      description: 'Takes evenly spread samples, equally many at every resolution.',
      reads: [read('scene.resolved', { as: 'picture', stage: 'resolve' })],
      writes: [write('exposure.grid', { as: 'light' })],
      program: wgsl`
        fn kernel(id: vec3u) -> Out {
          let size = vec2f(textureDimensions(picture, 0));
          var quarters = vec4f(0.0);
          for (var i = 0u; i < 64u; i++) {
            let at = vec2u(i % 8u, i / 8u);
            let uv = (vec2f(id.xy * 8u + at) + 0.5) / vec2f(u.target_size.xy * 8u);
            let color = textureLoad(picture, vec2i(uv * size), 0).rgb;
            quarters[at.x / 4u + at.y / 4u * 2u] += dot(color, vec3f(0.2126, 0.7152, 0.0722)) / 16.0;
          }
          return Out(max(log2(max(quarters, vec4f(1e-12))), vec4f(${darkest - 1}.0)));
        }
      `,
    }),
    pass.image('exposure.histogram', {
      description: 'Sorts the quarters of each row into bins, many texels at once.',
      reads: [read('exposure.grid', { as: 'light' })],
      writes: [write('exposure.histogram', { as: 'weights' })],
      program: {
        uses: ['exposure.weight'],
        code: wgsl`
          fn kernel(id: vec3u) -> Out {
            let own = vec4f(id.xxxx * 4u + vec4u(0u, 1u, 2u, 3u));
            var sum = vec4f(0.0);
            for (var x = 0u; x < ${grid[0]}u; x++) {
              let cell = vec2u(x, id.y);
              let weight = exposure_weight((vec2f(cell) + 0.5) / vec2f(${grid[0]}.0, ${grid[1]}.0));
              let quarters = textureLoad(light, vec2i(cell), 0);
              for (var q = 0u; q < 4u; q++) {
                // Black says nothing about the light in the scene.
                if (quarters[q] < ${darkest}.0) { continue; }
                let at = clamp((quarters[q] - ${darkest}.0) * ${(bins - 1) / (brightest - darkest)},
                  0.0, ${bins - 1}.0);
                // Shared by two bins, so that the mean stays exact.
                sum += weight * max(1.0 - abs(own - at), vec4f(0.0));
              }
            }
            return Out(sum);
          }
        `,
      },
    }),
    pass.image('exposure.measure', {
      description: 'Adds up the histogram, and moves the exposure towards what it says.',
      reads: [
        read('exposure.histogram', { as: 'rows' }),
        read('exposure.state', { as: 'before', previous: 1 }),
      ],
      writes: [write('exposure.state', { as: 'state' })],
      uniforms: {
        exposure_range: { type: 'vec2f', value: [minimum, Math.max(minimum, maximum)] },
        exposure_shares: { type: 'vec2f', value: [Math.min(low, high - 0.01), high] },
        exposure_speeds: { type: 'vec2f', value: [brighten, darken] },
        exposure_compensation: f32(compensation, 'EV'),
        exposure_delta: f32(input('time.delta'), 's'),
      },
      program: {
        code: wgsl`
          fn kernel(id: vec3u) -> Out {
            var bins: array<vec4f, ${bins / 4}>;
            var total = 0.0;
            for (var x = 0u; x < ${bins / 4}u; x++) {
              for (var y = 0u; y < ${grid[1]}u; y++) { bins[x] += textureLoad(rows, vec2u(x, y), 0); }
              total += dot(bins[x], vec4f(1.0));
            }
            var sum = 0.0;
            var counted = 0.0;
            var passed = 0.0;
            for (var i = 0u; i < ${bins}u; i++) {
              let from_ = max(passed, u.exposure_shares.x * total);
              passed += bins[i / 4u][i % 4u];
              let part = max(min(passed, u.exposure_shares.y * total) - from_, 0.0);
              sum += part * f32(i);
              counted += part;
            }
            // Reflected light meters are calibrated to K = 12.5 at ISO 100 (ISO 2720).
            var metered = u.exposure_range.x;
            if (counted > 0.0) {
              metered = sum / counted * ${(brightest - darkest) / (bins - 1)} + ${darkest}.0 + 3.0;
            }
            metered = clamp(metered, u.exposure_range.x, u.exposure_range.y);
            var adapted = metered;
            if (valid_before) {
              let old = textureLoad(before, vec2i(0), 0).x;
              let speed = select(u.exposure_speeds.y, u.exposure_speeds.x, metered > old);
              adapted = old + (metered - old) * (1.0 - exp(-speed * u.exposure_delta));
            }
            let exposure = exp2(u.exposure_compensation - adapted) / 1.2;
            return Out(vec4f(adapted, metered, exposure, 1.0));
          }
        `,
      },
    }),
    module('exposure.metered', {
      description: 'The exposure that the meter found in this frame.',
      fills: 'exposure.factor',
      reads: [read('exposure.state', { as: 'exposure_state' })],
      code: wgsl`
        fn exposure_factor() -> f32 { return textureLoad(exposure_state, vec2i(0), 0).z; }
      `,
    }),
    module('exposure.meteredBefore', {
      description: 'The exposure that the meter found in the previous frame.',
      fills: 'exposure.previous',
      reads: [read('exposure.state', { as: 'exposure_before', previous: 1 })],
      code: wgsl`
        fn exposure_previous() -> f32 {
          if (!valid_exposure_before) { return view.exposure; }
          return textureLoad(exposure_before, vec2i(0), 0).z;
        }
      `,
    }),
    debugView('exposure', {
      description:
        'Luminance against the metered mean: grey is equal, each step of blue or red is one stop darker or brighter.',
      resource: 'exposure.grid',
      show: 'exposure_heat(dot(value, vec4f(0.25)))',
      uses: ['exposure.heat'],
    }),
    module('exposure.heat', {
      description: 'Colours for luminance around the metered mean.',
      reads: [read('exposure.state', { as: 'exposure_heat_state' })],
      code: wgsl`
        fn exposure_heat(light: f32) -> vec3f {
          let stops = light + 3.0 - textureLoad(exposure_heat_state, vec2i(0), 0).x;
          let t = clamp(round(stops) / 6.0, -1.0, 1.0);
          return vec3f(0.5 + 0.5 * t, 0.5 - 0.4 * abs(t), 0.5 - 0.5 * t);
        }
      `,
    }),
  ],
})
