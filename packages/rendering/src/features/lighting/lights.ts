import { debugView, extent, module, pass, read, slot, texture, wgsl, write } from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'
import type { FeaturePart } from '../../ir/compose'

/** The lights of the world as shaders see them, with the slot that says which ones may matter. */
export const localLights: readonly FeaturePart[] = [
  slot('lighting.candidates', {
    description:
      'Which lights may reach a point: bit b of word w stands for light 32 w + b of scene.lights. It may name too many, never too few.',
    signature: 'fn lighting_candidates(p: vec3f, word: u32) -> u32',
    fallback: 'return 0xffffffffu;',
    space: 'world',
  }),
  module('lighting.lights', {
    description: 'Walks over the lights near a point, other than the sun.',
    uses: ['lighting.candidates', 'scene.lightSamples'],
    code: wgsl`
      /** Words of candidates that hold lights. */
      fn lights_words() -> u32 {
        return (u.scene_light_count + 31u) / 32u;
      }
      /** The candidates of a word as bits. Take them out from the lowest:
       * \`let i = word * 32u + firstTrailingBit(bits); bits &= bits - 1u;\` */
      fn lights_near(p: vec3f, word: u32) -> u32 {
        let left = u.scene_light_count - word * 32u;
        let used = select((1u << (left & 31u)) - 1u, 0xffffffffu, left >= 32u);
        return lighting_candidates(p, word) & used;
      }
    `,
  }),
  localLight(),
]

/** Field transport evaluates visibility per emitter, independently of the number,
 * brightness and evaluation order of other lights. The legacy path retains its shortcut. */
export function localLight(strict = false) {
  const skip = strict ? '' : 'if (all(light <= (other + sum) * 0.002)) { sum += light; continue; }'
  return module('lighting.local', {
    description: 'Light of lamps, spots, spheres and rectangles that a surface reflects.',
    uses: [
      'lighting.lights',
      'scene.lightSamples',
      'lighting.surface',
      'lighting.area',
      'light.visibility',
    ],
    code: wgsl`
      /** What light number i of scene.lights adds at a point, before shadows. */
      fn local_unshadowed(s: Shaded, p: vec3f, i: u32) -> vec3f {
        return local_prepared(s,p,i,area_prepare(s));
      }
      fn local_prepared(s: Shaded, p: vec3f, i: u32, prepared: PreparedArea) -> vec3f {
        let sample = scene_light(i, p);
        if (all(sample.illuminance <= vec3f(0.0))) { return vec3f(0.0); }
        let light = scene_lights[i];
        if (light.category == 0u) {
          return shading_light(s, sample.direction, sin(light.range)) * sample.illuminance;
        }
        if (light.radius <= 0.0) { return shading_light(s, sample.direction, 0.0) * sample.illuminance; }
        let center = scene_light_center(i) - p;
        let squared = max(dot(center, center), 1e-4);
        // The integrals cost far more than a point. They matter only where the light is not small
        // against the lobes, and in between both are blended.
        let size = max(light.radius, light.halfHeight) * inverseSqrt(squared);
        var sharpest = s.alpha;
        if (s.coat.x > 0.0) { sharpest = min(sharpest, s.coat.y * s.coat.y); }
        let part = smoothstep(0.1, 0.15, size / max(sharpest, 1e-4));
        var small = vec3f(0.0);
        if (part < 1.0) {
          let spread = select(size, 0.0, light.category == 3u);
          small = shading_light(s, sample.direction, spread) * sample.illuminance;
        }
        if (part == 0.0) { return small; }
        return mix(small, local_area(s, prepared, light, center, squared, sample), part);
      }
      /** The same for a light whose size counts. */
      fn local_area(s: Shaded, prepared: PreparedArea, light: SceneLight, center: vec3f, squared: f32, sample: LightSample) -> vec3f {
        if (light.category == 3u) {
          let x = light.right * light.radius;
          let y = cross(light.right, light.direction) * light.halfHeight;
          let area = 4.0 * light.radius * light.halfHeight;
          // The sample has the inverse square and the cosine at the light, which the integral
          // brings itself. What remains is the window and the colour.
          let facing = max(-dot(sample.direction, light.direction), 1e-4);
          return area_rect_prepared(s, prepared, center, x, y) * sample.illuminance * (squared / (facing * area));
        }
        let area = 3.14159265 * light.radius * light.radius;
        return area_ball_prepared(s, prepared, center, light.radius) * sample.illuminance * (squared / area);
      }
      /** Light of all lamps near a point that a surface reflects to the eye, cd/m^2. \`facet\` is
       * its normal without small bumps, which cast no shadow. \`other\` is light that it reflects
       * besides. */
      fn local_light(s: Shaded, p: vec3f, facet: vec3f, other: vec3f) -> vec3f {
        var sum = vec3f(0.0);
        var prepared: PreparedArea;
        var ready = false;
        for (var word = 0u; word < lights_words(); word++) {
          var bits = lights_near(p, word);
          while (bits != 0u) {
            let i = word * 32u + firstTrailingBit(bits);
            bits &= bits - 1u;
            if (!ready && scene_lights[i].category != 0u && scene_lights[i].radius > 0.0) {
              prepared = area_prepare(s);
              ready = true;
            }
            let light = local_prepared(s, p, i, prepared);
            if (all(light <= vec3f(0.0))) { continue; }
            // A lamp in daylight changes less than half a step of the display, with or without its
            // shadow, which is what costs the time.
            ${skip}
            sum += light * light_visibility(i, p, facet);
          }
        }
        return sum;
      }
    `,
  })
}

/** Lights per texel: four words of 32 bits. */
const texelLights = 128

/** Sorts the lights into cells of the view (Olsson et al. 2012), so that a pixel only looks at the
 * ones that can reach it. Each cell holds one bit per light, as in Drobot 2017: the order never
 * changes, nothing can overflow, and every cell is made on its own, on any device. */
export const clusteredLights = defineFeature({
  id: 'lighting.clusters',
  category: 'lighting',
  description: 'Lists the lights that can reach each cell of the view.',
  parameters: {
    lights: parameter.choice(
      256,
      [128, 256, 512, 1024],
      'Lights that are sorted. Every pixel looks at those beyond.',
    ),
    columns: parameter.integer(16, 'Cells across the screen.', { minimum: 1, maximum: 64 }),
    rows: parameter.integer(9, 'Cells down the screen.', { minimum: 1, maximum: 64 }),
    slices: parameter.integer(24, 'Cells along the view, thicker with distance.', {
      minimum: 2,
      maximum: 64,
    }),
    near: parameter.number(0.5, 'Where the second slice begins.', {
      ...{ minimum: 0.01, maximum: 100 },
      unit: 'm',
    }),
    far: parameter.number(400, 'Where the last slice begins, which has no end.', {
      ...{ minimum: 1, maximum: 100000 },
      unit: 'm',
    }),
  },
  build: ({ lights, columns, rows, slices, near, far }) => {
    const groups = lights / texelLights
    /** Slice of a distance d: 1 + log2(d / near) * rate. */
    const rate = (slices - 2) / Math.log2(Math.max(far / near, 1.01))
    return [
      texture('lighting.clusters', {
        description: 'Lights that can reach each cell of the view, as bits.',
        format: 'rgba32uint',
        size: extent.fixed(columns * slices, rows * groups),
        meaning: `texel (column + ${columns} slice, row + ${rows} group): lights ${texelLights} group + 32 channel + bit`,
      }),
      pass.image('lighting.clusters', {
        writes: [write('lighting.clusters', { as: 'bits' })],
        program: {
          uses: ['scene.lightSamples'],
          code: wgsl`
            fn slice_start(slice: u32) -> f32 {
              return select(${near} * exp2((f32(slice) - 1.0) / ${rate}), 0.0, slice == 0u);
            }
            fn kernel(id: vec3u) -> Out {
              let column = id.x % ${columns}u;
              let slice = id.x / ${columns}u;
              let row = id.y % ${rows}u;
              let first = (id.y / ${rows}u) * ${texelLights}u;
              // Slightly larger than the cell, against rounding.
              let front = slice_start(slice) * 0.9999;
              let back = select(slice_start(slice + 1u) * 1.0001, 1e7, slice == ${slices - 1}u);
              let zoom = 1.0 / vec2f(view.projection[0][0], view.projection[1][1]);
              let grid = vec2f(${columns}.0, ${rows}.0);
              let corner = vec2f(f32(column), f32(row));
              let low = ((corner - 0.0001) / grid * 2.0 - 1.0) * zoom;
              let high = ((corner + 1.0001) / grid * 2.0 - 1.0) * zoom;
              let least = vec3f(min(low * front, low * back), front);
              let most = vec3f(max(high * front, high * back), back);
              let center = (least + most) * 0.5;
              let reach = length(most - least) * 0.5;

              var words = array<u32, 4>(0u, 0u, 0u, 0u);
              let end = min(u.scene_light_count, first + ${texelLights}u);
              for (var i = first; i < end; i++) {
                let light = scene_lights[i];
                var hit = true;
                if (light.category != 0u) {
                  // To the right, down the screen and away from the camera.
                  let turned = view.view * vec4f(scene_light_center(i), 1.0);
                  let place = turned.xyz * vec3f(1.0, -1.0, -1.0);
                  let gap = clamp(place, least, most) - place;
                  hit = dot(gap, gap) <= light.range * light.range;
                  if (hit && light.category != 1u && slice != ${slices - 1}u) {
                    let aim = (view.view * vec4f(light.direction, 0.0)).xyz * vec3f(1.0, -1.0, -1.0);
                    let to = center - place;
                    let along = dot(to, aim);
                    hit = along >= -reach;
                    if (hit && light.category == 2u) {
                      // Wronski 2017: distance of the ball around the cell from the cone.
                      let c = light.cosOuter;
                      let s = sqrt(max(1.0 - c * c, 0.0));
                      let beside = sqrt(max(dot(to, to) - along * along, 0.0));
                      hit = c * beside - s * along <= reach * 1.0001;
                    }
                  }
                }
                if (hit) { words[(i - first) / 32u] |= 1u << (i & 31u); }
              }
              return Out(vec4u(words[0], words[1], words[2], words[3]));
            }
          `,
        },
      }),
      module('lighting.clusterLookup', {
        description: 'Finds the lights of the cell that a point is in.',
        fills: 'lighting.candidates',
        reads: [read('lighting.clusters', { as: 'lighting_clusters' })],
        code: wgsl`
          fn lighting_candidates(p: vec3f, word: u32) -> u32 {
            if (word >= ${lights / 32}u) { return 0xffffffffu; }
            let q = view.view * vec4f(p, 1.0);
            let place = q.xy * vec2f(view.projection[0][0], -view.projection[1][1]) / max(-q.z, 1e-6);
            // What the camera does not see is in no cell, so every light may reach it.
            if (q.z >= 0.0 || any(abs(place) >= vec2f(1.0))) { return 0xffffffffu; }
            let cell = vec2u((place * 0.5 + 0.5) * vec2f(${columns}.0, ${rows}.0));
            let depth = 1.0 + log2(-q.z / ${near}) * ${rate};
            let slice = u32(clamp(depth, 0.0, ${slices - 1}.0));
            let group = word / 4u;
            let texel = vec2u(cell.x + slice * ${columns}u, cell.y + group * ${rows}u);
            return textureLoad(lighting_clusters, texel, 0)[word % 4u];
          }
        `,
      }),
      module('lighting.clusterCount', {
        description: 'Counts the lights that a pixel has to look at.',
        uses: ['lighting.lights', 'frame.position'],
        code: wgsl`
          /** Black without a light, then blue, green, and red from 32 lights on. */
          fn cluster_heat(uv: vec2f, depth: f32) -> vec3f {
            var count = 0u;
            let p = frame_position(uv, max(depth, 1e-6));
            for (var word = 0u; word < lights_words(); word++) { count += countOneBits(lights_near(p, word)); }
            let t = log2(1.0 + f32(count)) / 5.0;
            return saturate(vec3f(t * 3.0 - 2.0, 1.0 - abs(t * 3.0 - 1.8), min(t * 3.0, 2.2 - t * 3.0)));
          }
        `,
      }),
      debugView('lights', {
        description: 'Lights that each pixel looks at: black none, blue few, green 10, red 32 and more.',
        resource: 'scene.depth',
        show: 'cluster_heat(uv, value.x)',
        uses: ['lighting.clusterCount'],
      }),
    ]
  },
})
