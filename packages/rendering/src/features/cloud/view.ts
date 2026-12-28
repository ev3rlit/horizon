import {
  debugView,
  extent,
  f32,
  lever,
  lifetime,
  module,
  pass,
  read,
  sampler,
  texture,
  wgsl,
  write,
} from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'

/** Order in which the pixels of a block are drawn, so that each frame fills the widest gap. */
export function blockOrder(stride: number): readonly (readonly [number, number])[] {
  const left = Array.from({ length: stride * stride }, (_, i) => [i % stride, Math.floor(i / stride)])
  const order = [left.shift()!]
  // Distances wrap around, because blocks repeat.
  const gap = (a: number, b: number) => Math.min(Math.abs(a - b), stride - Math.abs(a - b))
  while (left.length) {
    const nearest = left.map(([x, y]) =>
      Math.min(...order.map(([u, v], i) => gap(x, u) ** 2 + gap(y, v) ** 2 + i * 1e-3)),
    )
    order.push(...left.splice(nearest.indexOf(Math.max(...nearest)), 1))
  }
  return order as [number, number][]
}

/** Draws the clouds on the screen. Each frame follows the ray of one pixel in every block and takes
 * the others from the frames before, as Schneider 2015 does, so the picture is as sharp as the
 * screen. It draws over `skyComposite`; `skyBackground` would show the clouds of `cloudDome` a second
 * time behind these. */
export const cloudView = defineFeature({
  id: 'cloud.view',
  category: 'sky',
  description: 'Shows the clouds from the camera, in front of the sky and of everything behind them.',
  parameters: {
    stride: parameter.integer(
      3,
      'Width of the block of pixels of which one is drawn per frame. 1 draws all of them.',
      { minimum: 1, maximum: 4, unit: 'px' },
    ),
    divisor: parameter.integer(1, 'Render resolution divided by this for all of the clouds.', {
      minimum: 1,
      maximum: 4,
    }),
    step: parameter.number(10, 'Length of a step at the camera.', {
      minimum: 0.5,
      maximum: 1000,
      unit: 'm',
    }),
    growth: parameter.number(0.02, 'By how much of itself each step is longer than the last.', {
      minimum: 0.0001,
      maximum: 0.5,
    }),
    steps: parameter.integer(300, 'Most steps of a ray.', { minimum: 8, maximum: 2048 }),
    range: parameter.number(120000, 'Distance beyond which there are no clouds.', {
      minimum: 1000,
      maximum: 5e6,
      unit: 'm',
    }),
    memory: parameter.number(0.85, 'Weight of what a pixel showed before when it is drawn again.', {
      minimum: 0,
      maximum: 0.98,
    }),
  },
  build: ({ stride, divisor, step, growth, steps, range, memory }) => {
    const order = blockOrder(stride)
    const screen = extent.render(1, divisor)
    const history = { size: screen, lifetime: lifetime.history(1) }
    return [
      module('cloud.pixels', {
        description: 'Pixels that are drawn in a frame, and rays without the jitter of the camera.',
        code: wgsl`
          fn cloud_turn() -> vec2i {
            var order = array<vec2i, ${order.length}>(${order.map(([x, y]) => `vec2i(${x}, ${y})`).join(', ')});
            return order[view.frame % ${order.length}u];
          }
          fn cloud_ray(uv: vec2f) -> vec3f {
            let eye = vec3f((uv.x * 2.0 - 1.0) / view.projection[0][0],
              (1.0 - uv.y * 2.0) / view.projection[1][1], -1.0);
            return normalize((vec4f(eye, 0.0) * view.view).xyz);
          }
          /** Distance of what is opaque, m. The sky counts as very far. */
          fn cloud_wall(uv: vec2f, depth: f32) -> f32 {
            return min(length(frame_position(uv, depth)), 1e7);
          }
        `,
        uses: ['frame.position'],
      }),
      texture('cloud.trace', {
        description: 'Clouds along the rays of this frame.',
        format: 'rgba16float',
        size: extent.render(1, divisor * stride),
        meaning: 'rgb light, cd/m^2, a share of the background that shows through',
      }),
      texture('cloud.traceDistance', {
        format: 'rg16float',
        size: extent.render(1, divisor * stride),
        meaning: 'log2 of distances in m: r of the clouds, g of what is opaque',
      }),
      texture('cloud.picture', { ...history, format: 'rgba16float', meaning: 'like cloud.trace' }),
      texture('cloud.pictureDistance', {
        ...history,
        format: 'rgba16float',
        meaning: 'rg like cloud.traceDistance, b how often the pixel has been drawn',
      }),
      pass.image('cloud.trace', {
        evaluation: {
          version: 1,
          domain: 'view',
          consumer: 'camera',
          output: 'light',
          depends: ['time', 'view', 'jitter'],
          samples: [{ read: 'depth', footprint: { kind: 'all' } }],
        },
        description: 'Follows one ray per block of pixels.',
        reads: [read('scene.depth', { as: 'depth' })],
        writes: [
          write('cloud.trace', { as: 'light' }),
          write('cloud.traceDistance', { as: 'distance' }),
        ],
        uniforms: {
          march_range: f32(range, 'm'),
          march_step: f32(step, 'm'),
          march_growth: f32(growth),
        },
        program: {
          uses: ['cloud.march', 'cloud.pixels', 'atmosphere.aerial'],
          code: wgsl`
            fn kernel(id: vec3u) -> Out {
              // The size of the picture, whose last block may be cut off.
              let size = ceil(view.renderSize / ${divisor}.0);
              let pixel = min(vec2i(id.xy) * ${stride} + cloud_turn(), vec2i(size) - 1);
              let uv = (vec2f(pixel) + 0.5) / size;
              let texel = vec2i(uv * vec2f(textureDimensions(depth, 0)) * scale_depth);
              let wall = cloud_wall(uv, textureLoad(depth, texel, 0));
              // Interleaved gradient noise (Jimenez 2014), moved on whenever the pixel has its turn.
              let noise = fract(52.9829189 * fract(dot(vec2f(pixel), vec2f(0.06711056, 0.00583715))));
              let start = fract(noise + 0.61803399 * f32((view.frame / ${order.length}u) % 64u));
              var seen = cloud_march(cloud_ray(uv), min(wall, u.march_range), start,
                u.march_step, u.march_growth, ${steps}, view.pixelAngle * ${divisor}.0);
              // One look at the air at the mean distance is enough (Hillaire 2016).
              let air = atmosphere_aerial(uv, seen.distance);
              seen.light = seen.light * air.a + air.rgb * (1.0 - seen.through);
              return Out(vec4f(min(seen.light, vec3f(65000.0)), seen.through),
                log2(vec4f(max(seen.distance, 1.0), max(wall, 1.0), 1.0, 1.0)));
            }
          `,
        },
      }),
      pass.image('cloud.picture', {
        description: 'Puts the new pixels between those of earlier frames.',
        reads: [
          read('cloud.trace', { as: 'fresh' }),
          read('cloud.traceDistance', { as: 'fresh_distance' }),
          read('scene.depth', { as: 'depth' }),
          read('cloud.picture', { as: 'before', previous: 1 }),
          read('cloud.pictureDistance', { as: 'before_distance', previous: 1 }),
        ],
        writes: [
          write('cloud.picture', { as: 'light' }),
          write('cloud.pictureDistance', { as: 'distance' }),
        ],
        samplers: { smooth_: sampler() },
        program: {
          uses: ['cloud.pixels', 'cloud.layer'],
          code: wgsl`
            /** Catmull-Rom filter in five looks (Jimenez 2016). A bilinear one would blur more with
             * every frame. */
            fn sharp(uv: vec2f) -> vec4f {
              let size = vec2f(textureDimensions(before, 0));
              let at = uv * size;
              let middle = floor(at - 0.5) + 0.5;
              let f = at - middle;
              let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
              let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
              let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
              let w3 = f * f * (-0.5 + 0.5 * f);
              let w12 = w1 + w2;
              let near = (middle - 1.0) / size;
              let both = (middle + w2 / w12) / size;
              let far = (middle + 2.0) / size;
              var sum = textureSampleLevel(before, smooth_, both, 0.0) * (w12.x * w12.y);
              sum += textureSampleLevel(before, smooth_, vec2f(both.x, near.y), 0.0) * (w12.x * w0.y);
              sum += textureSampleLevel(before, smooth_, vec2f(near.x, both.y), 0.0) * (w0.x * w12.y);
              sum += textureSampleLevel(before, smooth_, vec2f(far.x, both.y), 0.0) * (w3.x * w12.y);
              sum += textureSampleLevel(before, smooth_, vec2f(both.x, far.y), 0.0) * (w12.x * w3.y);
              let weight = w12.x * w12.y + w12.x * w0.y + w0.x * w12.y + w3.x * w12.y + w12.x * w3.y;
              return sum / weight;
            }
            fn kernel(id: vec3u) -> Out {
              let size = vec2f(u.target_size.xy);
              let pixel = vec2i(id.xy);
              let uv = (vec2f(id.xy) + 0.5) / size;
              let texel = vec2i(uv * vec2f(textureDimensions(depth, 0)) * scale_depth);
              let wall = cloud_wall(uv, textureLoad(depth, texel, 0));
              let turn = cloud_turn();
              let last = vec2i(ceil(size / ${stride}.0)) - 1;
              // The new pixels around this one, weighted by how much of the same background they see.
              let at = vec2f(pixel - turn) / ${stride}.0;
              let base = vec2i(floor(at));
              let f = at - vec2f(base);
              var light = vec4f(0.0);
              var cloud = 0.0;
              var covered = 0.0;
              var total = 0.0;
              var least = vec4f(1e9);
              var most = vec4f(-1e9);
              for (var i = 0; i < 4; i++) {
                let c = vec2i(i & 1, i >> 1);
                let place = clamp(base + c, vec2i(0), last);
                let w = mix(1.0 - f, f, vec2f(c));
                let found = exp2(textureLoad(fresh_distance, place, 0).rg);
                let gap = log2(found.g / wall);
                let weight = (w.x * w.y + 0.05) / (0.003 + gap * gap);
                let color = textureLoad(fresh, place, 0);
                light += color * weight;
                cloud += found.r * weight * (1.0 - color.a);
                covered += weight * (1.0 - color.a);
                total += weight;
                if (abs(gap) < 1.0) {
                  least = min(least, color);
                  most = max(most, color);
                }
              }
              light /= total;
              let ray = cloud_ray(uv);
              let away = select(min(wall, 30000.0), cloud / max(covered, 1e-9), covered > 1e-4 * total);
              let mine = all((pixel % ${stride}) == turn);
              if (mine) { light = textureLoad(fresh, pixel / ${stride}, 0); }
              // Where this piece of cloud was a frame ago.
              let moved = vec3f(u.cloud_wind.x, 0.0, u.cloud_wind.y) * view.delta;
              let was = view.previousViewProjection * vec4f(ray * away - moved, 1.0);
              let then = vec2f(0.5 + 0.5 * was.x / was.w, 0.5 - 0.5 * was.y / was.w);
              var known = valid_before && valid_before_distance && was.w > 0.0
                && all(then > vec2f(0.0)) && all(then < vec2f(1.0));
              var drawn = 0.0;
              if (known) {
                let past = textureLoad(before_distance, vec2i(then * size), 0);
                let old_wall = exp2(past.g);
                drawn = past.b;
                // Something opaque in front of the clouds hid them then, or does so now.
                known = min(old_wall, wall) > away || abs(log2(old_wall / wall)) < 0.1;
              }
              if (known) {
                var old = sharp(then);
                // While the view moves, what the new pixels around do not have is a trail.
                let motion = length((then - uv) * size);
                let slack = (most - least) * 0.25 + vec4f(vec3f(0.02) * most.rgb, 0.02);
                old = mix(old, clamp(old, least - slack, most + slack),
                  select(0.0, saturate(motion - 0.25), most.a >= least.a));
                old = max(old, vec4f(0.0));
                // A mean of the first few, so that a pixel is right soon after it appears.
                light = select(old, mix(light, old, min(drawn / (drawn + 1.0), ${memory.toFixed(3)})), mine);
              }
              let count = select(0.0, drawn, known) + select(0.0, 1.0, mine);
              return Out(light, vec4f(log2(max(away, 1.0)), log2(max(wall, 1.0)), min(count, 64.0), 1.0));
            }
          `,
        },
      }),
      pass.image('cloud.composite', {
        description: 'Puts the clouds in front of the scene, and fog in front of the clouds.',
        reads: [
          read('cloud.picture', { as: 'picture' }),
          read('cloud.pictureDistance', { as: 'distances' }),
          ...(divisor > 1 ? [read('scene.depth', { as: 'depth' })] : []),
        ],
        writes: [
          write('scene.color', {
            ...{ as: 'color', stage: 'volume', mode: 'modify' },
            blend: 'premultiplied',
          }),
        ],
        program: {
          uses: ['volume.integrated', 'cloud.pixels'],
          code: wgsl`
            fn kernel(id: vec3u) -> Out {
              let uv = (vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy);
              ${
                divisor > 1
                  ? wgsl`
                      let wall = cloud_wall(uv, textureLoad(depth, vec2i(id.xy), 0));
                      let size = vec2f(textureDimensions(picture, 0)) * scale_picture;
                      let at = uv * size - 0.5;
                      let f = fract(at);
                      var seen = vec4f(0.0);
                      var away = 0.0;
                      var total = 0.0;
                      for (var i = 0; i < 4; i++) {
                        let c = vec2i(i & 1, i >> 1);
                        let place = clamp(vec2i(floor(at)) + c, vec2i(0), vec2i(size) - 1);
                        let w = mix(1.0 - f, f, vec2f(c));
                        let found = exp2(textureLoad(distances, place, 0).rg);
                        let gap = log2(found.g / wall);
                        let weight = (w.x * w.y + 0.05) / (0.003 + gap * gap);
                        seen += textureLoad(picture, place, 0) * weight;
                        away += found.r * weight;
                        total += weight;
                      }
                      seen /= total;
                      away /= total;`
                  : wgsl`
                      let seen = textureLoad(picture, vec2i(id.xy), 0);
                      let away = exp2(textureLoad(distances, vec2i(id.xy), 0).r);`
              }
              let cover = 1.0 - seen.a;
              if (cover <= 0.0) { return Out(vec4f(0.0)); }
              let fog = volume_integrated(uv, away);
              return Out(vec4f(seen.rgb * fog.a + fog.rgb * cover, cover));
            }
          `,
        },
      }),
      lever('cloud.growth', {
        description: 'By how much of itself each step is longer than the last. More makes it faster.',
        controls: { kind: 'uniform', pass: 'cloud.trace', name: 'march_growth' },
        levels: [growth * 4, growth * 2, growth],
      }),
      debugView('cloud.trace', {
        description: 'The clouds that this frame drew, sunny 16.',
        resource: 'cloud.trace',
        show: 'pow(saturate(value.rgb / 40000.0), vec3f(1.0 / 2.2))',
      }),
      debugView('cloud.through', {
        description: 'How much of the background shows through the clouds.',
        resource: 'cloud.picture',
        show: 'vec3f(value.a)',
      }),
    ]
  },
})
