import { debugView, extent, f32, lifetime, pass, read, texture, wgsl, write } from '../../ir/build'
import type { FeaturePart } from '../../ir/compose'
import type { Extent, Id } from '../../ir/types'
import { temporalModules } from './temporal'

/** Averages a noisy picture of the scene over frames, such as occlusion, reflections or light that
 * bounced. It returns parts for a feature: the texture `id` with the mean, `id.known` with the
 * number of samples and the distance, and the pass that writes both. Follow it with a spatial filter
 * that is wider where `id.known` has few samples. */
export function accumulateOverTime(
  options: Readonly<{
    /** Of the texture with the mean. */
    id: Id
    /** Texture of this frame, with the same size and the same mapping to the screen. */
    source: Id
    description: string
    meaning: string
    /** Default: render size. A change of the render size starts such a history again. */
    size?: Extent
    format?: 'rgba16float' | 'rg16float' | 'r16float'
    /** Most frames that count. More are smoother and slower to follow. Default 16. */
    frames?: number
    /** Deviations of the pixels around by which the history may differ; 0 lets it differ freely,
     * which is right for signals that are mostly noise. Default 1.5. */
    clip?: number
    /** Share of the distance within which two surfaces count as one. Default 0.05. */
    tolerance?: number
  }>,
): readonly FeaturePart[] {
  const { id, source, description, meaning, format = 'rgba16float' } = options
  const { size = extent.render(), frames = 16, clip = 1.5, tolerance = 0.05 } = options
  return [
    ...temporalModules,
    texture(id, { description, meaning, format, size, lifetime: lifetime.history(1) }),
    texture(`${id}.known`, {
      description: `How much ${id} knows about each texel.`,
      meaning: 'x samples in the mean, y 1 / distance, 1/m',
      format: 'rg16float',
      size,
      lifetime: lifetime.history(1),
    }),
    pass.image(`${id}.accumulate`, {
      description: `Adds ${source} to ${id}.`,
      reads: [
        read(source, { as: 'fresh' }),
        read(id, { as: 'history', previous: 1 }),
        read(`${id}.known`, { as: 'known', previous: 1 }),
      ],
      writes: [write(id, { as: 'mean' }), write(`${id}.known`, { as: 'samples' })],
      uniforms: { frames: f32(frames, 'frame'), clip: f32(clip), tolerance: f32(tolerance) },
      program: {
        uses: [
          ...['temporal.motion'],
          ...['temporal.validity', 'temporal.clip', 'temporal.accumulation'],
        ],
        code: wgsl`
          fn kernel(id: vec3u) -> Out {
            let texel = vec2i(id.xy);
            let size = vec2f(u.target_size.xy);
            let last = vec2i(u.target_size.xy) - 1;
            let uv = (vec2f(id.xy) + 0.5) / size;
            let moving = temporal_moving(vec2i(uv * temporal_extent()));
            let value = textureLoad(fresh, texel, 0);
            // The jitter is left out: following it would blur a still picture a little every frame.
            let then = uv - moving.motion;
            var old = vec4f(0.0);
            var weight = 0.0;
            var samples = 0.0;
            if (valid_history && valid_known && temporal_inside(then) > 0.0) {
              // Each of the four texels has to show the same surface (Schied et al. 2017).
              let at = then * size - 0.5;
              let first = vec2i(floor(at));
              let f = at - floor(at);
              for (var i = 0; i < 4; i++) {
                let corner = vec2i(i & 1, i >> 1);
                let place = clamp(first + corner, vec2i(0), last);
                let about = textureLoad(known, place, 0).xy;
                let share = select(1.0 - f, f, corner == vec2i(1));
                let part = share.x * share.y
                  * temporal_same(moving.before, about.y, u.tolerance + 2.0 * moving.own);
                old += textureLoad(history, place, 0) * part;
                samples += about.x * part;
                weight += part;
              }
            }
            if (weight <= 0.01 && valid_history && valid_known && temporal_inside(then) > 0.0) {
              // The jitter turns a texel on an edge from one surface to the other and back. What is
              // known about this one is then in a texel beside it.
              for (var i = 0; i < 9; i++) {
                let place = clamp(vec2i(then * size) + vec2i(i % 3, i / 3) - 1, vec2i(0), last);
                let about = textureLoad(known, place, 0).xy;
                let part = 0.25 * temporal_same(moving.before, about.y, u.tolerance + 2.0 * moving.own);
                old += textureLoad(history, place, 0) * part;
                samples += about.x * part;
                weight += part;
              }
            }
            if (weight > 0.01) {
              old /= weight;
              // Fewer valid texels tell less.
              samples = samples / weight * saturate(4.0 * weight);
            } else {
              old = value;
              samples = 0.0;
            }
            if (u.clip > 0.0 && samples > 0.0) {
              var around = neighbourhood_empty();
              for (var i = 0; i < 9; i++) {
                let other = clamp(texel + vec2i(i % 3, i / 3) - 1, vec2i(0), last);
                around = neighbourhood_add(around, textureLoad(fresh, other, 0), 1.0);
              }
              old = temporal_clip(old, neighbourhood_mean(around),
                neighbourhood_deviation(around) * u.clip);
            }
            let made = temporal_add(old, min(samples, u.frames - 1.0), value, 1.0, u.frames);
            return Out(made.value, vec4f(made.weight, moving.near, 0.0, 0.0));
          }
        `,
      },
    }),
    debugView(`${id}.known`, {
      description: `Frames that ${id} consists of. White is all ${frames}.`,
      resource: `${id}.known`,
      show: `vec3f(value.x / ${frames.toFixed(1)})`,
    }),
  ]
}
