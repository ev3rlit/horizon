import {
  cycle,
  debugView,
  extent,
  f32,
  input,
  module,
  pass,
  read,
  sampler,
  slot,
  texture,
  update,
  vec2f,
  wgsl,
  write,
} from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'
import { cloudMarch } from './march'
import { cloudNoise } from './noise'
import { weatherGradients, weatherSample } from './weather'

/** Texels along an edge of the map of the weather. */
const mapSize = 512

/** Where clouds are and how dense they are: a layer of air between two heights that is filled by
 * operators, each a slot that another module can take over. `cloud.coverage` and `cloud.kind` say what
 * the weather does over the land, `cloud.profile` how a kind of cloud is built up over its height,
 * `cloud.shape` its large forms, `cloud.erosion` what is missing at its edges and `cloud.lean` how
 * wind bends it. `cloudShadows`, `cloudView` and `cloudDome` show the result. It needs `skySlots` and
 * `cloudHost`. */
export const cloudLayer = defineFeature({
  id: 'cloud.layer',
  category: 'sky',
  description: 'A layer of clouds, composed from replaceable operators.',
  parameters: {
    bottom: parameter.number(1500, 'Height of the lower side of the layer.', {
      minimum: 0,
      maximum: 50000,
      unit: 'm',
    }),
    top: parameter.number(4000, 'Height of the upper side of the layer.', {
      minimum: 1,
      maximum: 60000,
      unit: 'm',
    }),
    extinction: parameter.number(0.06, 'Light that one metre of the densest cloud takes away.', {
      minimum: 1e-5,
      maximum: 1,
      unit: '1/m',
    }),
    kind: parameter.number(0.7, 'Kind of cloud: 0 flat sheets, 0.5 low heaps, 1 towers.', {
      minimum: 0,
      maximum: 1,
    }),
    variety: parameter.number(0.3, 'How much coverage and kind differ from place to place.', {
      minimum: 0,
      maximum: 1,
    }),
    spread: parameter.number(14000, 'Size of areas with much or little cloud.', {
      minimum: 500,
      maximum: 200000,
      unit: 'm',
    }),
    shapeSize: parameter.number(9000, 'Distance after which the large shapes repeat.', {
      minimum: 100,
      maximum: 200000,
      unit: 'm',
    }),
    detailSize: parameter.number(900, 'Distance after which the details repeat.', {
      minimum: 10,
      maximum: 20000,
      unit: 'm',
    }),
    erosion: parameter.number(0.35, 'How deep details cut into the edges.', { minimum: 0, maximum: 1 }),
    wisps: parameter.number(0.4, 'Height below which details are thin wisps instead of round puffs.', {
      minimum: 0,
      maximum: 1,
    }),
    softness: parameter.number(
      0.035,
      'Part of the shape over which the density grows to its full value.',
      {
        minimum: 0.01,
        maximum: 1,
      },
    ),
    lean: parameter.number(400, 'How far the wind carries the top ahead of the base.', {
      minimum: 0,
      maximum: 20000,
      unit: 'm',
    }),
    map: parameter.number(128000, 'Width of the area whose weather is known; it repeats beyond.', {
      minimum: 1000,
      maximum: 2e6,
      unit: 'm',
    }),
    noise: parameter.choice(128, [64, 128], 'Width of the noise of the shapes.', { unit: 'texel' }),
    weatherHz: parameter.number(
      0,
      'Weather map refresh rate. Zero samples every frame. Wind still advects density on every draw.',
      {
        minimum: 0,
        maximum: 120,
        unit: 'Hz',
      },
    ),
    sharedNoise: parameter.boolean(
      false,
      'Share the immutable shape and gradient lattices between views of the same world.',
    ),
    cacheWeatherGradients: parameter.boolean(
      false,
      'Keep the gradient lattice of the four built-in weather slices in a 10.5 MiB texture.',
    ),
  },
  build: (options) => [
    ...cloudNoise(options.noise, options.sharedNoise),
    ...(options.cacheWeatherGradients ? weatherGradients(options.sharedNoise) : []),
    ...cloudMarch,
    module('cloud.layer', {
      description: 'The sides of the layer, and places in it.',
      uses: ['sky.planet'],
      uniforms: {
        cloud_bottom: f32(options.bottom, 'm'),
        cloud_top: f32(Math.max(options.top, options.bottom + 1), 'm'),
        cloud_extinction: f32(options.extinction, '1/m'),
        cloud_drifted: vec2f(input('cloud.drift'), 'm'),
        cloud_wind: vec2f(input('cloud.wind'), 'm/s'),
      },
      code: wgsl`
        /** Place in the world of a point relative to the camera, with its height above the curved
         * ground in y. One metre at a distance of 8000 km is enough for clouds. */
        fn cloud_place(p: vec3f) -> vec3f {
          let camera = vec2f(view.cell.xz) * 1024.0 + view.origin.xz;
          return vec3f(camera.x + p.x, planet_height(p), camera.y + p.z);
        }
        /** World x and z of a point relative to the camera, for what travels with the wind. */
        fn cloud_carried(p: vec2f) -> vec2f {
          return vec2f(view.cell.xz) * 1024.0 + view.origin.xz + p - u.cloud_drifted;
        }
        /** 0 at the lower side of the layer and 1 at the upper one. */
        fn cloud_height(height: f32) -> f32 {
          return (height - u.cloud_bottom) / (u.cloud_top - u.cloud_bottom);
        }
      `,
    }),
    // ------------------------------------------------------------------ operators
    module('cloud.areas', {
      description: 'Smooth areas over the land.',
      uses: [
        'cloud.lattice',
        'cloud.layer',
        ...(options.cacheWeatherGradients ? ['cloud.cachedGradient'] : []),
      ],
      uniforms: {
        cloud_amount: f32(input('weather.cloudCoverage')),
        cloud_kind: f32(options.kind),
        cloud_variety: f32(options.variety),
        cloud_spread: f32(options.spread, 'm'),
      },
      code: wgsl`
        /** Around 0, mostly within 1. */
        fn cloud_areas(at: vec2f, layer: f32) -> f32 {
          // The lattice repeats after 64 areas, far beyond the map.
          let p = fract(vec3f(at.x, at.y, 0.0) / (64.0 * u.cloud_spread));
          var sum = 0.0;
          for (var i = 0; i < 3; i++) {
            let k = f32(1 << u32(i));
            let period = 64 << u32(i);
            sum += ${weatherSample(options.cacheWeatherGradients)} / k;
          }
          return 1.6 * sum;
        }
      `,
    }),
    slot('cloud.coverage', {
      description:
        'Share of the sky that clouds cover at a place, 0 to 1. `declareField` can fill it. What travels with the clouds has to be shifted by the input `cloud.drift`.',
      signature: 'fn cloud_coverage(p: vec2f) -> f32',
      fallback: wgsl`
        // Nothing stays nothing and full stays full; in between the areas differ.
        let c = u.cloud_amount;
        return saturate(c + 2.0 * u.cloud_variety * min(c, 1.0 - c) * cloud_areas(cloud_carried(p), 0.0));
      `,
      uses: ['cloud.areas'],
      space: 'world-xz',
    }),
    slot('cloud.kind', {
      description:
        'Kind of cloud at a place: 0 flat sheets, 0.5 low heaps, 1 towers. `declareField` can fill it.',
      signature: 'fn cloud_kind(p: vec2f) -> f32',
      fallback:
        'return saturate(u.cloud_kind + 0.5 * u.cloud_variety * cloud_areas(cloud_carried(p), 7.0));',
      uses: ['cloud.areas'],
      space: 'world-xz',
    }),
    slot('cloud.profile', {
      description:
        'How much of a cloud there is at a height between the sides of the layer, 0 to 1, for a kind of cloud.',
      signature: 'fn cloud_profile(height: f32, kind: f32) -> f32',
      fallback: wgsl`
        // Sheets are thin; heaps have a flat base and round off to a top that rises with the kind.
        let top = mix(0.14, 1.0, kind);
        let base = saturate(height / mix(0.04, 0.09, kind));
        let rest = saturate((top - height) / (top * mix(0.6, 0.85, kind)));
        return base * (1.0 - (1.0 - rest) * (1.0 - rest));
      `,
      space: 'none',
    }),
    slot('cloud.shape', {
      description:
        'Large forms from 0 to 1 at a place that moves with the wind, m, for a width of the pixel, m.',
      signature: 'fn cloud_shape(p: vec3f, width: f32) -> f32',
      fallback: 'return cloud_shape_noise(p, width);',
      uses: ['cloud.noise'],
      space: 'world',
    }),
    slot('cloud.erosion', {
      description:
        'What is missing at the edges, 0 to 1, at a place that moves with the wind and at a height between the sides of the layer, for a width of the pixel, m.',
      signature: 'fn cloud_erosion(p: vec3f, height: f32, width: f32) -> f32',
      fallback: 'return cloud_detail_noise(p, height, width);',
      uses: ['cloud.noise'],
      space: 'world',
    }),
    slot('cloud.lean', {
      description: 'How far the wind has carried a cloud at a height ahead of its base, m.',
      signature: 'fn cloud_lean(height: f32) -> vec2f',
      fallback: wgsl`
        let speed = length(u.cloud_wind);
        return select(vec2f(0.0), u.cloud_wind / max(speed, 1e-6), speed > 1e-6)
          * (height * ${options.lean.toFixed(1)});
      `,
      uses: ['cloud.layer'],
      space: 'world-xz',
    }),
    module('cloud.noise', {
      description: 'The noise of the shapes and details.',
      reads: [
        read('cloud.shape', { as: 'cloud_shape_table' }),
        read('cloud.detail', { as: 'cloud_detail_table' }),
      ],
      samplers: { cloud_tiled: sampler({ address: 'repeat', mip: 'linear' }) },
      uniforms: {
        cloud_shape_size: f32(options.shapeSize, 'm'),
        cloud_detail_size: f32(options.detailSize, 'm'),
        cloud_wisps: f32(options.wisps),
      },
      code: wgsl`
        fn cloud_shape_noise(p: vec3f, width: f32) -> f32 {
          let mip = log2(max(width * ${options.noise}.0 / u.cloud_shape_size, 1e-3));
          return textureSampleLevel(cloud_shape_table, cloud_tiled, p / u.cloud_shape_size, mip).r;
        }
        fn cloud_detail_noise(p: vec3f, height: f32, width: f32) -> f32 {
          let texel = u.cloud_detail_size / ${options.noise / 2}.0;
          var both = textureSampleLevel(cloud_detail_table, cloud_tiled, p / u.cloud_detail_size,
            log2(max(width / texel, 1e-3)));
          // Close to the eye the same noise again, finer. 3.7 keeps the two from lining up.
          let near = saturate(1.5 - 3.0 * width / texel);
          if (near > 0.0) {
            both += (textureSampleLevel(cloud_detail_table, cloud_tiled, p * 3.7 / u.cloud_detail_size,
              log2(max(3.7 * width / texel, 1e-3))) - 0.5) * 0.4 * near;
          }
          return mix(both.g, both.r, smoothstep(0.0, 1.0, height / max(u.cloud_wisps, 1e-3)));
        }
      `,
    }),
    // ------------------------------------------------------------------ the weather as a map
    // Only the coarse weather field is shared between ticks. Cloud rays, shape drift,
    // camera history and depth integration remain on the display clock.
    ...(options.weatherHz
      ? [cycle('cloud.weather', { update: update.frequency(options.weatherHz) })]
      : []),
    texture('cloud.map', {
      description: 'The weather over the land. A place always has the same texel.',
      format: 'rgba16float',
      size: extent.fixed(mapSize, mapSize),
      meaning: 'r coverage, g kind, ba how far the noise of the shapes is moved, in repeats of it',
    }),
    pass.image('cloud.map', {
      ...(options.weatherHz ? { cycle: 'cloud.weather' } : {}),
      description: 'Asks the weather once per texel, so that it may cost something.',
      writes: [write('cloud.map', { as: 'weather' })],
      uniforms: { map_size: f32(options.map, 'm') },
      program: {
        uses: ['cloud.layer', 'cloud.coverage', 'cloud.kind', 'cloud.areas'],
        code: wgsl`
          fn kernel(id: vec3u) -> Out {
            let camera = vec2f(view.cell.xz) * 1024.0 + view.origin.xz;
            let first = (vec2f(id.xy) + 0.5) / ${mapSize}.0 * u.map_size;
            // Of all places that share this texel, the one nearest to the camera.
            let at = first + u.map_size * round((camera - first) / u.map_size);
            // The noise of the shapes repeats. Pulled about by smooth areas, its copies differ.
            // Areas of the size of the weather would smear the shapes.
            let q = cloud_carried(at - camera) * 0.25;
            return Out(vec4f(cloud_coverage(at - camera), cloud_kind(at - camera),
              cloud_areas(q, 21.0), cloud_areas(q, 33.0)));
          }
        `,
      },
    }),
    module('cloud.density', {
      description: 'Density of the clouds at a place.',
      uses: [...['cloud.layer', 'cloud.profile', 'cloud.shape', 'cloud.erosion', 'cloud.lean']],
      reads: [read('cloud.map', { as: 'cloud_map' })],
      samplers: { cloud_map_tiled: sampler({ address: 'repeat' }) },
      uniforms: {
        cloud_map_size: f32(options.map, 'm'),
        cloud_eroded: f32(options.erosion),
        cloud_softness: f32(options.softness),
      },
      code: wgsl`
        fn cloud_weather(p: vec3f) -> vec4f {
          return textureSampleLevel(cloud_map, cloud_map_tiled, p.xz / u.cloud_map_size, 0.0);
        }
        /** How much cloud the weather allows at a place and a height between the sides of the layer.
         * Where it is 0 nothing else has to be asked. */
        fn cloud_allowed(p: vec3f, height: f32) -> f32 {
          if (height <= 0.0 || height >= 1.0) { return 0.0; }
          let weather = cloud_weather(p);
          return weather.r * cloud_profile(height, weather.g);
        }
        /** Density from 0 to 1 at a place of cloud_place, for a width of the pixel, m. */
        fn cloud_density(p: vec3f, width: f32) -> f32 {
          let height = cloud_height(p.y);
          if (height <= 0.0 || height >= 1.0) { return 0.0; }
          let weather = cloud_weather(p);
          let allowed = weather.r * cloud_profile(height, weather.g);
          if (allowed <= 0.0) { return 0.0; }
          let drift = u.cloud_drifted + cloud_lean(height);
          let q = vec3f(p.x - drift.x, p.y, p.z - drift.y);
          let moved = weather.ba * ${(options.shapeSize * 0.4).toFixed(1)};
          // Schneider 2022: the noise shows as far as the weather allows.
          let body = cloud_shape(q + vec3f(moved.x, 0.0, moved.y), width) - (1.0 - allowed);
          if (body <= 0.0) { return 0.0; }
          // Erosion takes most where the body is thin and leaves its core alone.
          let cut = cloud_erosion(q, height, width) * u.cloud_eroded;
          return saturate((body - cut * saturate(1.0 - body * 2.0) * 0.6) / u.cloud_softness);
        }
      `,
    }),
    debugView('cloud.map', {
      description: 'Red the coverage and green the kind of cloud over the land.',
      resource: 'cloud.map',
      show: 'vec3f(value.rg, 0.0)',
    }),
  ],
})
