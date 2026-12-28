import {
  debugView,
  extent,
  f32,
  lever,
  lifetime,
  module,
  pass,
  read,
  texture,
  wgsl,
  write,
} from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'
import { previousExposureSlot } from '../common/display'
import { temporalModules } from '../common/temporal'
import { sharpen } from './sharpen'

export { renderScales } from './policy'

/** Makes `scene.resolved` from many frames, each of which sees other places inside of the pixels:
 * antialiasing at equal sizes, and more detail than one frame has when the scene is rendered
 * smaller than it is shown. It takes the place of `bilinearResolve`. */
export const temporalResolve = defineFeature({
  id: 'resolve.temporal',
  category: 'resolve',
  description: 'Adds up jittered frames to a sharp and steady picture at output size.',
  parameters: {
    frames: parameter.integer(
      32,
      'Frames that a still picture is averaged over. More are smoother and follow changes of light more slowly.',
      { minimum: 2, maximum: 256, unit: 'frame' },
    ),
    movingFrames: parameter.integer(
      10,
      'The same for what moves on screen. More are smoother, and softer, because each frame resamples the picture.',
      { minimum: 1, maximum: 256, unit: 'frame' },
    ),
    clip: parameter.number(
      1.25,
      'Standard deviations by which old colours may differ from the pixels around. More flickers less and leaves longer trails.',
      { minimum: 0.25, maximum: 8 },
    ),
    thin: parameter.boolean(
      true,
      'Remembers features thinner than a pixel, which single frames miss, for one round of the jitter.',
    ),
    limitSkyOutliers: parameter.boolean(
      false,
      'Limit isolated bright and dark samples in empty sky at presentation. Disable to retain point light sources such as stars. Preserves temporal histories.',
    ),
    freshBackground: parameter.boolean(
      false,
      'Use the current colour behind a receding edge only when the samples enclosing the output centre agree on depth. Preserve both histories.',
    ),
    limitMovingHighlights: parameter.boolean(
      false,
      'Fade unsupported bright history toward the current colour on fast, continuous surfaces. Leaves both histories intact.',
    ),
    rejectDivergentHistory: parameter.boolean(
      false,
      'Restart the background when a closer neighbour moves at least one output pixel relative to it.',
    ),
    sharpness: parameter.number(0.3, 'Contrast adaptive sharpening of the result. 0 is none.', {
      minimum: 0,
      maximum: 1,
    }),
    detail: parameter.number(
      -0.5,
      'Bias of the mip level of textures at equal sizes. A smaller render size adds its own.',
      { minimum: -2, maximum: 0, unit: 'mip' },
    ),
  },
  build: ({
    frames,
    movingFrames,
    clip,
    thin,
    limitSkyOutliers,
    sharpness,
    detail,
    rejectDivergentHistory,
    freshBackground,
    limitMovingHighlights,
  }) => [
    ...temporalModules,
    previousExposureSlot,
    ...slotFillers(detail),
    texture('temporal.moving', {
      description: 'Movement of the nearest surface around each rendered pixel.',
      format: 'rgba16float',
      meaning:
        'xy current UV - previous UV, z 1 / distance in the previous frame, 1/m, w share of the distance that the surface moved by itself',
    }),
    texture('temporal.marks', {
      description: 'Rendered pixels that need special care.',
      format: 'rgba8unorm',
      meaning:
        'r part of a thin feature, g share that has no usable history, b takes the movement of a neighbour that leaves it, a has something around that moves otherwise',
    }),
    texture('temporal.color', {
      description: 'The mean of all frames so far.',
      format: 'rgba16float',
      size: extent.output(),
      lifetime: lifetime.history(1),
      meaning: 'rgb scene-linear luminance, cd/m^2, a weight in samples',
    }),
    texture('temporal.surface', {
      description: 'What the next frame has to know about the pixels of this one.',
      format: 'rgba16float',
      size: extent.output(),
      lifetime: lifetime.history(1),
      meaning:
        'x 1 / distance, 1/m, y strength of the memory of a thin feature, and 2 more on the edge of something that passes, z and w mean and deviation over time of the luma around, compressed',
    }),
    preparePass(rejectDivergentHistory),
    accumulatePass({ frames, movingFrames, clip, thin, rejectDivergentHistory }),
    sharpen(sharpness, freshBackground, limitMovingHighlights, limitSkyOutliers),
    lever('temporal.sharpness', {
      description: 'Contrast adaptive sharpening of the result.',
      controls: { kind: 'uniform', pass: 'temporal.sharpen', name: 'sharpness' },
      levels: sharpness ? [0, sharpness] : [0],
    }),
    debugView('temporal.weight', {
      description: `Samples that a pixel consists of. White is all ${frames}.`,
      resource: 'temporal.color',
      show: `vec3f(value.a / ${frames}.0)`,
    }),
    debugView('temporal.thin', {
      description: 'Thin features that are remembered.',
      resource: 'temporal.surface',
      show: 'vec3f(value.y % 2.0)',
    }),
    debugView('temporal.flicker', {
      description: 'How much the luma around a pixel changes from frame to frame.',
      resource: 'temporal.surface',
      show: 'vec3f(value.w * 8.0)',
    }),
    debugView('temporal.marks', {
      description:
        'Red thin features of this frame, green what has no usable history, blue what is beside something that passes.',
      resource: 'temporal.marks',
      show: 'value.rgb',
    }),
  ],
})

/** Tells the other features how frames differ. */
const slotFillers = (detail: number) => [
  module('temporal.sequence', {
    description: 'Every frame is one sample of a sequence.',
    fills: 'temporal.phase',
    code: 'fn temporal_phase() -> u32 { return view.frame; }\n',
  }),
  module('temporal.shift', {
    description: 'The jitter of the camera.',
    fills: 'temporal.jitter',
    code: 'fn temporal_jitter() -> vec2f { return view.jitter; }\n',
  }),
  module('temporal.footprint', {
    description: 'Filters textures for the size of the output.',
    fills: 'temporal.detail',
    uniforms: { temporal_bias: f32(detail, 'mip') },
    code: wgsl`
      fn temporal_detail() -> f32 {
        return min(1.0, view.renderSize.y / view.outputSize.y) * exp2(u.temporal_bias);
      }
    `,
  }),
]

const preparePass = (rejectDivergentHistory: boolean) =>
  pass.image('temporal.prepare', {
    description: 'Finds movement and thin features at render size.',
    reads: [
      read('scene.color', { as: 'color' }),
      read('scene.depth', { as: 'depth' }),
      read('gbuffer.material', { as: 'material', optional: true }),
      read('scene.reactive', { as: 'reactive', optional: true }),
    ],
    writes: [write('temporal.moving', { as: 'moving' }), write('temporal.marks', { as: 'marks' })],
    program: {
      uses: ['temporal.motion', 'temporal.color', 'exposure.previous'],
      code: wgsl`
      fn luma_at(texel: vec2i, last: vec2i, exposure: f32) -> f32 {
        let c = temporal_compress(textureLoad(color, clamp(texel, vec2i(0), last), 0).rgb, exposure);
        return temporal_ycocg(c).x;
      }
      /** 1 on a line or a dot of one pixel: brighter or darker than all that is unlike it, and not
       * part of any two by two pixels that are alike (FSR 2). */
      fn thin_at(texel: vec2i, last: vec2i, exposure: f32) -> f32 {
        let own = luma_at(texel, last, exposure);
        var alike = 16u;
        var low = 1e9;
        var high = -1e9;
        for (var i = 0; i < 9; i++) {
          if (i == 4) { continue; }
          let other = luma_at(texel + vec2i(i % 3, i / 3) - 1, last, exposure);
          if (max(own, other) < min(own, other) * 1.05 + 1e-3) { alike |= 1u << u32(i); }
          else { low = min(low, other); high = max(high, other); }
        }
        if (high < low || (own <= high && own >= low)) { return 0.0; }
        // The four squares that contain the middle: bits 0 1 3 4, 1 2 4 5, 3 4 6 7 and 4 5 7 8.
        let square = (alike & 27u) == 27u || (alike & 54u) == 54u
          || (alike & 216u) == 216u || (alike & 432u) == 432u;
        return select(1.0, 0.0, square);
      }
      fn kernel(id: vec3u) -> Out {
        let texel = vec2i(id.xy);
        let last = vec2i(u.target_size.xy) - 1;
        let nearest = temporal_nearest(texel);
        let found = temporal_moving(nearest);
        // Across an edge things may move apart. Both sides of it hold a mixture of colours.
        var farthest = nearest;
        var least = 1e9;
        for (var i = 0; i < 9; i++) {
          let other = clamp(texel + vec2i(i % 3, i / 3) - 1, vec2i(0), last);
          let reversed = textureLoad(depth, other, 0);
          if (reversed < least) { least = reversed; farthest = other; }
        }
        let apart = (found.motion - temporal_moving(farthest).motion) * view.outputSize;
        let edge = saturate(length(apart));
        ${
          rejectDivergentHistory
            ? wgsl`
                let center = temporal_moving(texel);
                let own = (found.motion - center.motion) * view.outputSize;
                // Inverse depths. Motion alone also changes on an unbroken sloping surface.
                // A fully reactive, parting edge cannot borrow the foreground's samples.
                if (center.near < 0.92 * found.near && dot(own, own) >= 1.0) {
                  return Out(vec4f(found.motion, found.before, found.own), vec4f(0.0, 1.0, 1.0, 1.0));
                }
              `
            : 'let own = (found.motion - temporal_moving(texel).motion) * view.outputSize;'
        }
        let parting = saturate(4.0 * length(own));
        // Whatever covers a part of a pixel also covers its neighbours in other frames.
        var changing = 0.0;
        for (var i = 0; i < 9; i++) {
          let other = clamp(texel + vec2i(i % 3, i / 3) - 1, vec2i(0), last);
          if (has_material) { changing = max(changing, textureLoad(material, other, 0).a); }
          if (has_reactive) { changing = max(changing, textureLoad(reactive, other, 0).r); }
        }
        return Out(vec4f(found.motion, found.before, found.own),
          vec4f(thin_at(texel, last, exposure_previous()), changing, parting, edge));
      }
    `,
    },
  })

/** Optional owner data is a native rgba8unorm token with one preserved frame.
 * The material point and every contributing history tap must agree before accumulation. */
export const accumulatePass = (
  options: Readonly<{
    frames: number
    movingFrames: number
    clip: number
    thin: boolean
    rejectDivergentHistory: boolean
  }>,
  owner?: string,
) =>
  pass.image('temporal.accumulate', {
    description: 'Adds the samples of this frame to the history of each shown pixel.',
    reads: [
      read('scene.color', { as: 'color' }),
      read('scene.depth', { as: 'depth' }),
      read('temporal.moving', { as: 'moving' }),
      read('temporal.marks', { as: 'marks' }),
      read('temporal.color', { as: 'history', previous: 1 }),
      read('temporal.surface', { as: 'surface', previous: 1 }),
      ...(owner
        ? [read(owner, { as: 'owner_now' }), read(owner, { as: 'owner_then', previous: 1 })]
        : []),
    ],
    writes: [write('temporal.color', { as: 'mean' }), write('temporal.surface', { as: 'known' })],
    uniforms: {
      limit_still: f32(options.frames, 'frame'),
      limit_moving: f32(Math.min(options.movingFrames, options.frames), 'frame'),
      clip: f32(options.clip),
    },
    program: {
      uses: [
        'temporal.color',
        'temporal.clip',
        'temporal.sampling',
        'temporal.validity',
        'temporal.accumulation',
        'temporal.jitter',
        'exposure.previous',
      ],
      code: wgsl`
        /** The history between its texels, compressed. */
        fn history_at(uv: vec2f, size: vec2f, exposure: f32) -> vec4f {
          let at = uv * size - 0.5;
          let first = vec2i(floor(at));
          let last = vec2i(size) - 1;
          let f = at - floor(at);
          let x = temporal_weights(f.x);
          let y = temporal_weights(f.y);
          var sum = vec3f(0.0);
          var low = vec3f(1e9);
          var high = vec3f(-1e9);
          var weight = 0.0;
          for (var j = 0; j < 4; j++) {
            for (var i = 0; i < 4; i++) {
              let texel = textureLoad(history, clamp(first + vec2i(i, j) - 1, vec2i(0), last), 0);
              let c = temporal_ycocg(temporal_compress(texel.rgb, exposure));
              sum += c * (x[i] * y[j]);
              if ((i == 1 || i == 2) && (j == 1 || j == 2)) {
                low = min(low, c);
                high = max(high, c);
                weight += texel.a * mix(1.0 - f.x, f.x, f32(i - 1)) * mix(1.0 - f.y, f.y, f32(j - 1));
              }
            }
          }
          return vec4f(clamp(sum, low, high), weight);
        }
        fn kernel(id: vec3u) -> Out {
          let size = vec2f(u.target_size.xy);
          let uv = (vec2f(id.xy) + 0.5) / size;
          let exposure = exposure_previous();
          let rendered = vec2f(textureDimensions(color, 0)) * scale_color;
          let last = vec2i(rendered) - 1;
          // Where this place is among the rendered pixels of the frame.
          let at = (uv + temporal_jitter()) * rendered - 0.5;
          let middle = vec2i(round(at));
          let offset = vec2f(middle) - at;
          let nearest = clamp(middle, vec2i(0), last);
          let ratio = max(size.y / rendered.y, 1.0);

          let moved = textureLoad(moving, nearest, 0);
          let mark = textureLoad(marks, nearest, 0);
          ${
            options.rejectDivergentHistory
              ? wgsl`
                  if (mark.r == 0.0 && mark.g == 1.0 && mark.b == 1.0 && mark.a == 1.0) {
                    // A wide startup filter would mix the moving neighbour straight back in.
                    let fresh = textureLoad(color, nearest, 0).rgb;
                    let luma = temporal_ycocg(temporal_compress(fresh, exposure)).x;
                    return Out(vec4f(fresh, 1.0),
                      vec4f(textureLoad(depth, nearest, 0) / view.near, 2.0, luma, 0.0));
                  }
                `
              : ''
          }let then = uv - moved.xy;
          let speed = length(moved.xy * size);

          // ------------------------------------------------ what is known from before
          var trust = temporal_inside(then);
          if (!valid_history || !valid_surface) { trust = 0.0; }${
            owner
              ? wgsl`
          // Owner tokens are packed bytes, never interpolated. The same cubic history taps as history_at.
          if (!valid_owner_then) { trust = 0.0; }
          if (trust > 0.0) {
            let token = textureLoad(owner_now, nearest, 0);
            let past = then * size - 0.5;
            let base = vec2i(floor(past));
            let wx = temporal_weights(fract(past.x));
            let wy = temporal_weights(fract(past.y));
            for (var y = 0; y < 4; y++) {
              for (var x = 0; x < 4; x++) {
                let p = clamp(base + vec2i(x, y) - 1, vec2i(0), last);
                if (wx[x] * wy[y] != 0.0 && any(textureLoad(owner_then, p, 0) != token)) {
                  trust = 0.0;
                }
              }
            }
          }`
              : ''
          }
          var before = vec4f(0.0);
          if (trust > 0.0) {
            let place = vec2i(then * size);
            let last_shown = vec2i(size) - 1;
            before = textureLoad(surface, clamp(place, vec2i(0), last_shown), 0);
            let edge = before.y >= 2.0;
            before.y -= select(0.0, 2.0, edge);
            var found = before.x;
            // The samples of still edges and thin things lie elsewhere every time, so only what was
            // nearer all around has gone.
            let step = i32(ceil(ratio));
            for (var i = 0; i < 9; i++) {
              let away = (vec2i(i % 3, i / 3) - 1) * step;
              found = min(found,
                textureLoad(surface, clamp(place + away, vec2i(0), last_shown), 0).x);
            }
            trust *= temporal_uncovered(moved.z, found, 0.03 + 2.0 * moved.w);
            // The edge of something that moves was here and has left, and a part of its colour is in
            // the history.
            if (edge && mark.a < 0.5) { trust = 0.0; }
          }

          // ------------------------------------------------ what this frame shows
          // A fresh history takes a wide filter, so that a single frame makes a smooth picture. A
          // long one takes only what is close to the shown pixel, which is what makes it sharp.
          let own = textureLoad(history, clamp(vec2i(then * size), vec2i(0), vec2i(size) - 1), 0).a;
          // At the full ratio so few samples count that neighbouring rows differ.
          let sharp = mix(1.0, max(1.0, 0.85 * ratio), saturate(trust * own * 0.5 - 0.5));
          var around = neighbourhood_empty();
          var sum = vec3f(0.0);
          var total = 0.0;
          for (var i = 0; i < 9; i++) {
            let step = vec2i(i % 3, i / 3) - 1;
            let texel = textureLoad(color, clamp(middle + step, vec2i(0), last), 0).rgb;
            let c = temporal_ycocg(temporal_compress(texel, exposure));
            let away = offset + vec2f(step);
            let distance = length(away);
            let weight = temporal_lanczos(distance * sharp);
            sum += c * weight;
            total += weight;
            around = neighbourhood_add(around, vec4f(c, 0.0), exp(-distance * distance));
          }
          let mean = neighbourhood_mean(around);
          let deviation = neighbourhood_deviation(around);

          // ------------------------------------------------ how far to believe the history
          let gone = abs(mean.x - before.z) - 3.0 * before.w - 0.02;
          let steady = (1.0 - smoothstep(0.0, 0.1, gone)) * trust * (1.0 - mark.g);
          var keep = 0.0;
          ${
            options.thin
              ? wgsl`
                  // It fades within one round of the jitter unless it is seen again.
                  keep = (before.y - 1.0 / (8.0 * ratio * ratio)) * steady;
                  let inside = all(abs(offset) * ratio <= vec2f(0.5));
                  if (inside && mark.r > 0.5) { keep = 1.0; }
                  keep = saturate(keep / (1.0 + 4.0 * moved.w * view.renderSize.y));`
              : ''
          }
          var old = vec4f(clamp(sum / max(total, 1e-3), around.low.rgb, around.high.rgb), 0.0);
          if (trust > 0.0) {
            old = history_at(then, size, exposure);
            let extent = deviation * u.clip * (1.0 + saturate(1.0 - speed * 4.0))
              + vec4f(before.w * 2.0 * steady, 0.0, 0.0, 0.0);
            let inside = temporal_clip(vec4f(old.rgb, 0.0), mean, extent).rgb;
            old = vec4f(mix(inside, old.rgb, saturate(keep * 4.0) * steady), old.a * trust * (1.0 - 0.9 * mark.g));
          }
          // The sum of all samples times their kernel, as if all had been taken in one frame.
          // Smaller frames add less weight each, and the limit counts frames.
          var limit = mix(u.limit_still, max(u.limit_moving / (ratio * ratio), 2.0), saturate(speed * 8.0));
          // The background beside something that passes moves along with its edge for a while.
          limit = mix(limit, min(limit, 3.0), mark.b);
          let made = temporal_add(vec4f(old.rgb, 0.0), min(old.a, limit), vec4f(sum / select(total, 1e-4, abs(total) < 1e-4), 0.0),
            total, limit);
          // Negative parts of the kernel must not make rings.
          let result = clamp(made.value.rgb, min(around.low.rgb, old.rgb), max(around.high.rgb, old.rgb));

          var drift = vec2f(mean.x, 0.0);
          if (trust > 0.0) {
            let away = abs(mean.x - before.z);
            drift = mix(vec2f(mean.x, away), before.zw, 0.9 * steady);
          }
          return Out(
            vec4f(temporal_expand(temporal_rgb(result), exposure), max(made.weight, 0.0)),
            vec4f(textureLoad(depth, nearest, 0) / view.near, keep + select(0.0, 2.0, mark.a >= 0.5), drift));
        }
      `,
    },
  })
