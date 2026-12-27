import { f32, pass, read, wgsl, write } from '../../ir/build'
import { movingHighlights } from './highlights'
import { skyOutliers } from './sky'

/** Writes `scene.resolved` from the mean of the frames. The history itself stays unsharpened, or
 * every frame would sharpen it again. It is RCAS of FSR 1: each pixel takes as much from its four
 * neighbours as the range of the display allows. */
export const sharpen = (
  sharpness: number,
  freshBackground = false,
  limitMovingHighlights = false,
  limitSkyOutliers = false,
) => {
  const finish = (value: string) =>
    limitMovingHighlights ? `moving_highlights(texel, own, ${value})` : value
  const unsharpened = `if (u.sharpness <= 0.0) { return Out(vec4f(${finish('own')}, 1.0)); }`
  return pass.image('temporal.sharpen', {
    description: 'Sharpens the mean of the frames.',
    reads: [
      read('temporal.color', { as: 'mean' }),
      ...(freshBackground || limitMovingHighlights
        ? [read('scene.color', { as: 'fresh' }), read('temporal.marks', { as: 'marks' })]
        : []),
    ],
    writes: [write('scene.resolved', { as: 'color', stage: 'resolve' })],
    uniforms: { sharpness: f32(sharpness) },
    program: {
      uses: [
        'temporal.color',
        'exposure.previous',
        ...(freshBackground || limitMovingHighlights || limitSkyOutliers
          ? ['temporal.motion', 'temporal.jitter']
          : []),
      ],
      code: wgsl`
        ${limitMovingHighlights ? movingHighlights : ''}fn at(texel: vec2i, exposure: f32) -> vec3f {
          let last = vec2i(u.target_size.xy) - 1;
          return temporal_compress(textureLoad(mean, clamp(texel, vec2i(0), last), 0).rgb, exposure);
        }
        fn kernel(id: vec3u) -> Out {
          let texel = vec2i(id.xy);
          ${
            freshBackground
              ? wgsl`
            // A jittered foreground texel is not evidence of the background. Use
            // only this ray's colour, after verifying a real depth and motion gap.
            // Keep this decision out of both history attachments.
            let uv = (vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy);
            let rendered = temporal_extent();
            let point = (uv + temporal_jitter()) * rendered - 0.5;
            let last = vec2i(rendered) - 1;
            let closest = clamp(vec2i(round(point)), vec2i(0), last);
            let mark = textureLoad(marks, closest, 0);
            if (mark.b >= 0.99 && mark.a >= 0.99) {
              let center = temporal_moving(closest);
              let neighbour = temporal_nearest(closest);
              let front = temporal_moving(neighbour);
              let apart = (front.motion - center.motion) * view.outputSize;
              // At the leading edge the same depth gap points against the
              // relative motion. A jittered background sample there would
              // erase the arriving foreground. Test both vectors in output pixels.
              let toward_front = vec2f(neighbour - closest) * view.outputSize / rendered;
              if (center.near > 0.0 && center.near < 0.92 * front.near &&
                  dot(apart, apart) >= 1.0 && dot(apart, toward_front) > 0.0) {
                // A trailing ray may already see past the object while the
                // output centre is still covered. Require the entire footprint
                // enclosing that centre to agree with the far depth.
                let low_texel = vec2i(floor(point));
                let high_texel = vec2i(ceil(point));
                var clear_support = true;
                for (var i = 0; i < 4; i++) {
                  let tap = vec2i(select(low_texel.x, high_texel.x, i % 2 == 1),
                                  select(low_texel.y, high_texel.y, i >= 2));
                  let depth = textureLoad(temporal_depth, clamp(tap, vec2i(0), last), 0) / view.near;
                  if (min(depth, center.near) < 0.92 * max(depth, center.near)) {
                    clear_support = false;
                  }
                }
                if (clear_support) {
                  return Out(vec4f(textureLoad(fresh, closest, 0).rgb, 1.0));
                }
              }
            }
          `
              : ''
          }let known = textureLoad(mean, texel, 0);
          let own = known.rgb;
          ${limitSkyOutliers ? '' : unsharpened + '\n          '}let exposure = exposure_previous();
          let e = temporal_compress(own, exposure);
          let b = at(texel + vec2i(0, -1), exposure);
          let d = at(texel + vec2i(-1, 0), exposure);
          let f = at(texel + vec2i(1, 0), exposure);
          let h = at(texel + vec2i(0, 1), exposure);
          let low = min(min(b, d), min(f, h));
          let high = max(max(b, d), max(f, h));
          let down = min(low, e) / max(4.0 * high, vec3f(1e-5));
          let up = (1.0 - max(high, e)) / min(4.0 * low - 4.0, vec3f(-1e-5));
          let most = max(-down, up);
          var lobe = max(-0.1875, min(max(most.r, max(most.g, most.b)), 0.0)) * u.sharpness;
          // The first frames after a cut still have steps, which must not become clearer.
          lobe *= saturate(known.a / 4.0);
          // Single pixels that stand out are noise more often than detail.
          let luma = vec3f(0.25, 0.5, 0.25);
          let mean_ = 0.25 * dot(b + d + f + h, luma);
          let range = max(dot(high, luma), dot(e, luma)) - min(dot(low, luma), dot(e, luma));
          lobe *= 1.0 - 0.5 * saturate(abs(mean_ - dot(e, luma)) / max(range, 1e-5));
          let c = (lobe * (b + d + f + h) + e) / (4.0 * lobe + 1.0);
          ${limitSkyOutliers ? skyOutliers + unsharpened + '\n          ' : ''}return Out(vec4f(${finish('temporal_expand(c, exposure)')}, 1.0));
        }
      `,
    },
  })
}
