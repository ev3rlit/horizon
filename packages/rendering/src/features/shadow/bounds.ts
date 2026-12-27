import { extent, input, lifetime, pass, read, texture, wgsl, write } from '../../ir/build'

// In units of the input texture at each step. A fine cell protects a 4x4 square
// plus 3 texels on every side. A coarse cell protects a 32x32 square plus 27.
export const casterLevels = [
  { id: 'shadow.peaks', source: 'shadow.cascades', stride: 4, border: 3 },
  { id: 'shadow.farPeaks', source: 'shadow.peaks', stride: 8, border: 6 },
] as const

/** Maxima of the final reversed depth, after terrain and moving casters. Match the
 * update of the original map, including frames that only copy the static cache.
 * An R32 float round-trip preserves a stored depth. Half precision can round down. */
export function casterBounds(resolution: number, count: number) {
  let size = resolution
  return casterLevels.flatMap(({ id, source, stride, border }) => {
    size /= stride
    const width = stride + 2 * border
    return [
      texture(id, {
        description: 'Maximum caster depth over a group of texels including neighbouring casters.',
        meaning: 'reversed linear depth, 1 towards the sun',
        format: 'r32float',
        shape: '2d-array',
        size: extent.fixed(size, size, count),
        lifetime: lifetime.persistent(),
      }),
      ...Array.from({ length: count }, (_, layer) =>
        pass.image(id + layer, {
          when: input(`shadow.cascade${layer}.update`),
          reads: [read(source, { as: 'previous_depth' })],
          writes: [write(id, { as: 'upper', layer })],
          program: wgsl`
            fn kernel(id: vec3u) -> Out {
              let last = vec2i(textureDimensions(previous_depth, 0)) - 1;
              let first = vec2i(id.xy) * ${stride} - ${border};
              var peak = 0.0;
              for (var y = 0; y < ${width}; y++) {
                for (var x = 0; x < ${width}; x++) {
                  let at = clamp(first + vec2i(x, y), vec2i(0), last);
                  peak = max(peak, textureLoad(previous_depth, at, id.z, 0)${source === 'shadow.cascades' ? '' : '.r'});
                }
              }
              return Out(vec4f(peak));
            }
          `,
        }),
      ),
    ]
  })
}

export const boundReads = () => [
  read('shadow.peaks', { as: 'shadow_near_max' }),
  read('shadow.farPeaks', { as: 'shadow_far_max' }),
]

/** Inside shadow_filter, with offsets in metres. A blocker must be within both
 * the search radius and the cone (height * spread + 1.5 texels). Outside the
 * fine cell, it cannot pass the latter if the coarse peak adds < 1 texel.
 * No blockers => radius stays 1.5. Even the extra texel of bilinear comparison
 * is covered by the fine cell. The slope correction can only increase the
 * receiver depth. Strict tests leave room for rounding at cell boundaries. */
export const skipLit = wgsl`
  if (all(uv >= vec2f(0.0)) && all(uv < vec2f(1.0)) && place.z > 0.0 && place.z <= 1.0
      && spread >= 0.0 && search <= 24.0 * texel) {
    let cell = vec2i(uv * texels);
    let near_peak = textureLoad(shadow_near_max, cell / 4, cascade, 0).r;
    if (place.z > near_peak) {
      let far_peak = textureLoad(shadow_far_max, cell / 32, cascade, 0).r;
      let cone = max(far_peak - place.z, 0.0) * scale.y * spread;
      if (search <= 2.5 * texel || cone < texel) { return 1.0; }
    }
  }
`
