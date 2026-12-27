import { wgsl } from '../../ir/build'

/** A moving reflection need not travel with the surface carrying it. Filter
 * only the displayed result. Both histories and thin detail remain available
 * on the next frame even if a bright highlight leaves the current footprint. */
export const movingHighlights = wgsl`
  fn moving_highlights(texel: vec2i, averaged: vec3f, resolved: vec3f) -> vec3f {
    let uv = (vec2f(texel) + 0.5) / vec2f(u.target_size.xy);
    let rendered = temporal_extent();
    let point = (uv + temporal_jitter()) * rendered - 0.5;
    let last = vec2i(rendered) - 1;
    let middle = vec2i(round(point));
    let closest = clamp(middle, vec2i(0), last);
    let weights = vec3f(0.2126, 0.7152, 0.0722);
    let carried = dot(averaged, weights);
    // Reject the common case before walking the footprint. A stop above
    // the maximum must also be a stop above the closest sample.
    let own = dot(textureLoad(fresh, closest, 0).rgb, weights);
    if (carried <= 2.0 * own) { return resolved; }
    let center = temporal_moving(closest);
    let motion = center.motion * view.outputSize;
    if (center.near <= 0.0 || dot(motion, motion) < 1.0 || textureLoad(marks, closest, 0).r > 0.5) {
      return resolved;
    }
    var high = 0.0;
    var current = vec3f(0.0);
    for (var i = 0; i < 9; i++) {
      let tap = middle + vec2i(i % 3, i / 3) - 1;
      let sample_at = clamp(tap, vec2i(0), last);
      let depth = textureLoad(temporal_depth, sample_at, 0) / view.near;
      if (min(depth, center.near) < 0.92 * max(depth, center.near)) { return resolved; }
      let rgb = textureLoad(fresh, sample_at, 0).rgb;
      high = max(high, dot(rgb, weights));
      let w = max(vec2f(0.0), 1.0 - abs(vec2f(tap) - point));
      current += rgb * (w.x * w.y);
    }
    // Roll into the bilinear reconstruction instead of switching at a hard
    // edge. The ratio is exposure independent, including for dark surfaces.
    return mix(resolved, current, smoothstep(2.0, 2.25, carried / max(high, 1e-6)));
  }
`
