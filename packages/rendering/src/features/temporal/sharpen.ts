import { f32, pass, read, wgsl, write } from '../../ir/build'

/** Writes `scene.resolved` from the mean of the frames. The history itself stays unsharpened, or
 * every frame would sharpen it again. It is RCAS of FSR 1: each pixel takes as much from its four
 * neighbours as the range of the display allows. */
export const sharpen = (sharpness: number) =>
  pass.image('temporal.sharpen', {
    description: 'Sharpens the mean of the frames.',
    reads: [read('temporal.color', { as: 'mean' })],
    writes: [write('scene.resolved', { as: 'color', stage: 'resolve' })],
    uniforms: { sharpness: f32(sharpness) },
    program: {
      uses: ['temporal.color', 'exposure.previous'],
      code: wgsl`
        fn at(texel: vec2i, exposure: f32) -> vec3f {
          let last = vec2i(u.target_size.xy) - 1;
          return temporal_compress(textureLoad(mean, clamp(texel, vec2i(0), last), 0).rgb, exposure);
        }
        fn kernel(id: vec3u) -> Out {
          let texel = vec2i(id.xy);
          let known = textureLoad(mean, texel, 0);
          let own = known.rgb;
          if (u.sharpness <= 0.0) { return Out(vec4f(own, 1.0)); }
          let exposure = exposure_previous();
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
          return Out(vec4f(temporal_expand(c, exposure), 1.0));
        }
      `,
    },
  })
