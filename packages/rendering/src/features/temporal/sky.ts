import { wgsl } from '../../ir/build'

/** A sparse cloud sample can acquire the same subpixel lock as a thin wire.
 * Only limit isolated extrema in the displayed sky. Keep the unclipped mean
 * and surface history, including any point that a later view might resolve. */
export const skyOutliers = wgsl`
  let level = dot(e, luma);
  let peers = vec4f(dot(b,luma), dot(d,luma), dot(f,luma), dot(h,luma));
  let lowest = min(min(peers.x,peers.y), min(peers.z,peers.w));
  let highest = max(max(peers.x,peers.y), max(peers.z,peers.w));
  let bound = clamp(level, lowest, highest);
  let gap = abs(level - bound) / max(max(bound, level), 1e-4);
  if (gap > 0.04) {
    let sky_uv = (vec2f(texel) + 0.5) / vec2f(u.target_size.xy) + temporal_jitter();
    let shape = temporal_extent();
    let middle = clamp(vec2i(round(sky_uv * shape - 0.5)), vec2i(0), vec2i(shape) - 1);
    // Keep both sides of a silhouette. No opaque surface may be in the 3x3 footprint.
    if (textureLoad(temporal_depth, temporal_nearest(middle), 0) <= 0.0) {
      let safe = mix(c, clamp(e, low, high), smoothstep(0.04, 0.08, gap));
      return Out(vec4f(temporal_expand(safe, exposure), 1.0));
    }
  }
`
