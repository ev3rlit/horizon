import { debugView, extent, f32, lever, module, pass, read, texture, wgsl, write } from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'

/** Four texels around a place, and then the twelve around those. */
const around = Array.from({ length: 16 }, (_, i) => [(i % 4) - 1, Math.floor(i / 4) - 1] as const).sort(
  (a, b) => Math.max(...a.map((v) => Math.abs(v - 0.5))) - Math.max(...b.map((v) => Math.abs(v - 0.5))),
)

/** Shows what fills `volume.medium` by following rays at a lower resolution, and fills
 * `volume.integrated`, with which everything that draws puts it in front of itself. Sun, clouds and
 * shadows come from their slots. */
export const mediumMarch = defineFeature({
  id: 'volume.march',
  category: 'sky',
  description: 'Light that fog, smoke and dust scatter towards the camera, with shafts of light.',
  parameters: {
    divisor: parameter.integer(3, 'Render resolution divided by this.', { minimum: 1, maximum: 8 }),
    steps: parameter.integer(32, 'Steps along a ray.', { minimum: 1, maximum: 512 }),
    range: parameter.number(4000, 'Distance beyond which nothing is added.', {
      minimum: 1,
      maximum: 1e6,
      unit: 'm',
    }),
    forward: parameter.number(0.6, 'Mean cosine of scattering: 0 even, near 1 straight on.', {
      minimum: -0.95,
      maximum: 0.95,
    }),
  },
  build: ({ divisor, steps, range, forward }) => {
    const size = extent.render(1, divisor)
    const parts = (suffix: string, what: string) => [
      texture(`volume.light${suffix}`, {
        description: what,
        format: 'rgba16float',
        size,
        meaning: 'rgb scattered light, cd/m^2, a transmittance',
      }),
      texture(`volume.reach${suffix}`, {
        description: what,
        format: 'rg16float',
        size,
        meaning: 'log2 of distances in m: r where the ray ended, g mean distance of the medium',
      }),
    ]
    return [
      ...parts('Raw', 'The medium along one ray of each block of pixels, with offsets that differ.'),
      ...parts('', 'The medium along one ray of each block of pixels.'),
      pass.image('volume.march', {
        evaluation: {
          version: 1,
          domain: 'view',
          consumer: 'medium',
          output: 'light',
          depends: ['time', 'view', 'jitter'],
          samples: [
            {
              read: 'depth',
              footprint: {
                kind: 'grid',
                step: [divisor, divisor],
                shift: [0, 0],
                halo: [divisor - 1, divisor - 1],
                edge: 'clamp',
              },
            },
          ],
        },
        description: 'Follows the rays.',
        reads: [read('scene.depth', { as: 'depth' })],
        writes: [write('volume.lightRaw', { as: 'light' }), write('volume.reachRaw', { as: 'reach' })],
        uniforms: { medium_range: f32(range, 'm'), medium_forward: f32(forward) },
        program: {
          uses: [
            ...[
              'volume.medium',
              'volume.emptyTail',
              'frame.position',
              'sun.light',
              'sun.incident',
              'sun.visibility',
            ],
            'sky.irradiance',
          ],
          code: wgsl`
            fn kernel(id: vec3u) -> Out {
              // Blocks take the nearest or the farthest of their pixels in turns, so that both sides
              // of an edge find a ray of theirs (Jansen and Bavoil 2011).
              let farthest = ((id.x + id.y) & 1u) == 0u;
              let last = vec2i(vec2f(textureDimensions(depth, 0)) * scale_depth) - 1;
              let corner = vec2i(id.xy) * ${divisor};
              var place = min(corner, last);
              var d = textureLoad(depth, place, 0);
              for (var i = 1; i < ${divisor * divisor}; i++) {
                let at = min(corner + vec2i(i % ${divisor}, i / ${divisor}), last);
                let other = textureLoad(depth, at, 0);
                if (select(other > d, other < d, farthest)) {
                  d = other;
                  place = at;
                }
              }
              let uv = (vec2f(place) + 0.5) / vec2f(last + 1);
              let ray = frame_ray(uv);
              let end = min(select(1e9, length(frame_position(uv, d)), d > 0.0), u.medium_range);
              // Sixteen offsets in a square of four by four, which the next pass averages.
              let cell = id.xy & vec2u(3u);
              let start = (f32((cell.x ^ cell.y) * 4u + (2u * cell.x + cell.y) % 4u) + 0.5) / 16.0;
              let g = u.medium_forward;
              let phase = (1.0 - g * g) / (4.0 * 3.14159265
                * pow(1.0 + g * g - 2.0 * g * dot(ray, sun_toward()), 1.5));
              // The mean light of all directions, from the halves above and below.
              let around = (sky_irradiance(vec3f(0.0, 1.0, 0.0)) + sky_irradiance(vec3f(0.0, -1.0, 0.0)))
                / (2.0 * 3.14159265);
              var light = vec3f(0.0);
              var through = 1.0;
              var weighted = 0.0;
              var near = 0.0;
              for (var i = 0; i < ${steps}; i++) {
                let x = f32(i + 1) / ${steps}.0;
                let far = end * x * x;
                let t = mix(near, far, start);
                let width = far - near;
                near = far;
                let p = ray * t;
                if (through == 0.0 || volume_empty_tail(p, ray)) { break; }
                let medium = volume_medium(p);
                if (medium.a <= 0.0) { continue; }
                let left = exp(-medium.a * width);
                // Exact for an even medium, so few steps lose no energy.
                let share = through * (1.0 - left);
                if (share > 0.0) {
                  let sun = sun_incident(p, sun_visibility(p, sun_toward()));
                  light += medium.rgb / medium.a * (sun * phase + around) * share;
                }
                weighted += t * share;
                through *= left;
              }
              let middle = select(0.5 * end, weighted / (1.0 - through), through < 0.99999);
              return Out(vec4f(min(light, vec3f(65000.0)), through),
                log2(vec4f(max(end, 1e-3), max(middle, 1e-3), 1.0, 1.0)));
            }
          `,
        },
      }),
      pass.image('volume.smooth', {
        evaluation: {
          version: 1,
          domain: 'view',
          consumer: 'medium',
          output: 'light',
          depends: [],
          samples: ['raw', 'raw_reach'].map((read) => ({
            read,
            footprint: {
              kind: 'grid' as const,
              step: [1, 1] as const,
              shift: [0, 0] as const,
              halo: [2, 2] as const,
              edge: 'clamp' as const,
            },
          })),
        },
        description: 'Averages the offsets among rays that end at about the same distance.',
        reads: [read('volume.lightRaw', { as: 'raw' }), read('volume.reachRaw', { as: 'raw_reach' })],
        writes: [write('volume.light', { as: 'light' }), write('volume.reach', { as: 'reach' })],
        program: wgsl`
          fn kernel(id: vec3u) -> Out {
            let own = textureLoad(raw_reach, vec2i(id.xy), 0).r;
            var light = vec4f(0.0);
            var reach = vec2f(0.0);
            var total = 0.0;
            for (var i = 0; i < 25; i++) {
              let c = vec2i(i % 5, i / 5) - 2;
              let at = clamp(vec2i(id.xy) + c, vec2i(0), vec2i(u.target_size.xy) - 1);
              let found = textureLoad(raw_reach, at, 0).rg;
              // Half of the outer texels on both sides: every one of the sixteen counts the same.
              let even = select(1.0, 0.5, abs(c.x) == 2) * select(1.0, 0.5, abs(c.y) == 2);
              let weight = even * saturate(1.25 - 15.0 * abs(found.r - own));
              light += textureLoad(raw, at, 0) * weight;
              reach += found * weight;
              total += weight;
            }
            return Out(light / total, vec4f(reach / total, 0.0, 1.0));
          }
        `,
      }),
      module('volume.light', {
        description: 'The medium up to a distance along a pixel.',
        fills: 'volume.integrated',
        reads: [
          read('volume.light', { as: 'medium_light' }),
          read('volume.reach', { as: 'medium_reach' }),
        ],
        code: wgsl`
          fn volume_integrated(uv: vec2f, distance: f32) -> vec4f {
            let size = vec2f(textureDimensions(medium_light, 0)) * scale_medium_light;
            // The picture may end inside of the last block.
            let at = uv * view.renderSize / ${divisor}.0 - 0.5;
            let asked = min(log2(max(distance, 1e-3)), ${Math.log2(range).toFixed(4)});
            var around = array<vec2i, ${around.length}>(${around.map(([x, y]) => `vec2i(${x}, ${y})`).join(', ')});
            var light = vec4f(0.0);
            var total = 0.0;
            var nearest = 1e9;
            for (var i = 0; i < ${around.length}; i++) {
              // The rays further out are asked only if none of the first four ended near the place.
              if (i == 4 && nearest < 0.1) { break; }
              let place = clamp(vec2i(floor(at)) + around[i], vec2i(0), vec2i(size) - 1);
              let w = max(1.0 - abs(at - floor(at) - vec2f(around[i])), vec2f(0.0));
              let reach = textureLoad(medium_reach, place, 0).rg;
              var seen = textureLoad(medium_light, place, 0);
              let end = exp2(reach.r);
              let middle = exp2(reach.g);
              if (distance < end && seen.a < 1.0) {
                // As much of it as an even stretch around its mean distance has up to here.
                let from_ = max(2.0 * middle - end, 0.0);
                let to = min(2.0 * middle, end);
                let part = saturate((distance - from_) / max(to - from_, 1e-3));
                let through = pow(max(seen.a, 1e-4), part);
                seen = vec4f(seen.rgb * (1.0 - through) / (1.0 - max(seen.a, 1e-4)), through);
              }
              // Rays that ended before the place know less about it than those that went on.
              let gap = abs(asked - reach.r) + 4.0 * max(asked - reach.r, 0.0);
              nearest = min(nearest, gap);
              let weight = (w.x * w.y + 0.05) / (0.003 + gap * gap);
              light += seen * weight;
              total += weight;
            }
            return light / total;
          }
        `,
      }),
      lever('volume.range', {
        description: 'Distance up to which the medium is followed.',
        controls: { kind: 'uniform', pass: 'volume.march', name: 'medium_range' },
        levels: [range / 4, range / 2, range],
      }),
      debugView('volume.light', {
        description: 'Scattered light of the medium, sunny 16.',
        resource: 'volume.light',
        show: 'pow(saturate(value.rgb / 40000.0), vec3f(1.0 / 2.2))',
      }),
      debugView('volume.through', {
        description: 'How much of the scene shows through the medium.',
        resource: 'volume.light',
        show: 'vec3f(value.a)',
      }),
    ]
  },
})
