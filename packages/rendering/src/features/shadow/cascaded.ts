import { implementation } from '../../ir/compose'
import {
  debugView,
  extent,
  f32,
  input,
  lifetime,
  module,
  pass,
  read,
  sampler,
  texture,
  u32,
  uniformArray,
  wgsl,
  write,
} from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'
import { instanceFlag } from '../../scene/layout'
import { cullInstances } from '../common/culling'
import { boundReads, casterBounds, skipLit } from './bounds'
import { casterModule, drawCasters } from './casters'
import { blindSlot, patternModule } from './filter'

const caster = 'shadow.caster'

/** Shadows of the sun from near to far. It fills `sun.visibility`; `shadowHost` decides where the
 * maps lie and when each is drawn. */
export const cascadedShadows = defineFeature({
  id: 'shadow.cascaded',
  category: 'lighting',
  description: 'Stable cascaded shadow maps of the sun with penumbrae that widen with distance.',
  parameters: {
    count: parameter.integer(4, 'Number of cascades.', { minimum: 1, maximum: 6 }),
    resolution: parameter.choice(2048, [512, 1024, 2048, 4096], 'Width and height of each map.', {
      unit: 'texel',
    }),
    distance: parameter.number(300, 'Distance from the camera at which the shadows end.', {
      minimum: 1,
      maximum: 20000,
      unit: 'm',
    }),
    nearest: parameter.number(8, 'Distance that the first cascade covers.', {
      minimum: 0.1,
      maximum: 1000,
      unit: 'm',
    }),
    distribution: parameter.number(1, 'Spacing of the cascades: 0 even, 1 by equal ratios.', {
      minimum: 0,
      maximum: 1,
    }),
    blend: parameter.number(0.1, 'Part of a cascade over which it fades into the next one.', {
      minimum: 0.01,
      maximum: 0.5,
    }),
    margin: parameter.number(
      0.1,
      'Part of a map beyond what is needed now, so that it stays valid while the camera moves.',
      { minimum: 0, maximum: 0.5 },
    ),
    reach: parameter.number(
      10000,
      'Distance towards the sun up to which casters have exact depth. A triangle that goes on beyond it is bent.',
      {
        minimum: 1,
        maximum: 20000,
        unit: 'm',
      },
    ),
    interval: parameter.integer(
      4,
      'Frames between updates of the last cascade while casters move. Nearer ones follow sooner, and the first in every frame.',
      { minimum: 1, maximum: 60 },
    ),
    sunStep: parameter.number(0.0005, 'Turn of the sun after which the maps are drawn again.', {
      minimum: 0,
      maximum: 0.1,
      unit: 'rad',
    }),
    cache: parameter.boolean(
      true,
      'Keeps what stands still in a second set of maps, so that only moving casters are drawn again.',
    ),
    soft: parameter.boolean(
      true,
      'Widens the penumbra with the distance to the caster, as the disc of the sun does.',
    ),
    litBounds: parameter.boolean(
      false,
      'Build depth maxima when a cascade changes to skip soft filtering of fully lit receivers.',
    ),
    maximumPenumbra: parameter.number(24, 'Largest radius of a penumbra.', {
      minimum: 2,
      maximum: 128,
      unit: 'texel',
    }),
    samples: parameter.integer(16, 'Comparisons per pixel. Each covers four texels.', {
      minimum: 1,
      maximum: 64,
    }),
    rotate: parameter.boolean(
      true,
      'Turns the samples in each pixel, which trades bands in wide penumbrae for fine noise.',
    ),
    lod: parameter.choice(
      'camera',
      ['camera', 'finest'],
      'Levels of detail to draw: those that the camera shows, or always the finest.',
    ),
  },
  build: (options) => {
    const { count, resolution, cache, samples, soft, rotate, blend } = options
    const bounded = soft && options.litBounds
    const size = extent.fixed(resolution, resolution, count)
    const shape = {
      format: 'depth32float',
      size,
      shape: '2d-array',
      lifetime: lifetime.persistent(),
    } as const
    const cascades = Array.from({ length: count }, (_, i) => cascade(i, options))
    return [
      casterModule(caster),
      patternModule('shadow.pattern', 'shadow'),
      blindSlot,
      texture('shadow.cascades', {
        ...shape,
        description: 'Depth of the nearest caster towards the sun, one layer per cascade.',
        stages: ['still', 'moving'],
        meaning: 'linear depth, 1 towards the sun',
      }),
      ...(cache
        ? [
            texture('shadow.still', {
              ...shape,
              description: 'Like shadow.cascades, without the casters that moved recently.',
              meaning: 'linear depth, 1 towards the sun',
            }),
          ]
        : []),
      ...cascades.flatMap((item) => item.shared),
      ...(bounded ? casterBounds(resolution, count) : []),
      implementation('compute', { needs: ['compute'] }, ...cascades.flatMap((item) => item.compute)),
      implementation('host', {}, ...cascades.flatMap((item) => item.host)),
      module('shadow.cascadeLookup', {
        description: 'Finds the cascades of a point and how much each counts.',
        uniforms: {
          shadow_matrices: uniformArray('mat4x4f', count, input('shadow.cascades.matrices')),
          shadow_areas: uniformArray('vec4f', count, input('shadow.cascades.areas')),
          shadow_scales: uniformArray('vec4f', count, input('shadow.cascades.scales')),
        },
        code: wgsl`
          const SHADOW_CASCADES = ${count}u;
          /** Weight of a cascade at a point, before nearer cascades take their part. */
          fn shadow_weight(cascade: u32, p: vec3f) -> f32 {
            let place = (u.shadow_matrices[cascade] * vec4f(p, 1.0)).xyz;
            let area = u.shadow_areas[cascade];
            // Distances to the border of the sphere and to the bottom of the map, over the radius. A
            // point below the bottom, as in a deep valley, would lie behind the empty map itself.
            let inside = min(1.0 - length(place.xy - area.xy) / area.z, place.z * area.w);
            return saturate(inside * ${(1 / blend).toFixed(4)});
          }
          /** Number of the cascade that counts most, or SHADOW_CASCADES beyond the last. */
          fn shadow_cascade(p: vec3f) -> u32 {
            for (var i = 0u; i < SHADOW_CASCADES; i++) {
              if (shadow_weight(i, p) > 0.5) { return i; }
            }
            return SHADOW_CASCADES;
          }
        `,
      }),
      module('shadow.cascadeBlind', {
        description: 'Tells how near to a point casters are too small for the cascade there.',
        fills: 'shadow.blind',
        uses: ['shadow.cascadeLookup'],
        code: wgsl`
          fn shadow_blind(p: vec3f) -> f32 {
            let cascade = shadow_cascade(p);
            if (cascade == SHADOW_CASCADES) { return 1e6; }
            // The lift of the receiver and the filter around it take up to four texels.
            return 4.0 * u.shadow_scales[cascade].z;
          }
        `,
      }),
      module('shadow.sunVisibility', {
        description: 'Filters the cascades around a point.',
        fills: 'sun.visibility',
        uses: ['shadow.cascadeLookup', 'shadow.pattern'],
        reads: [
          read('shadow.cascades', { as: 'shadow_map', compare: true }),
          ...(soft ? [read('shadow.cascades', { as: 'shadow_depth' })] : []),
          ...(bounded ? boundReads() : []),
        ],
        samplers: { shadow_compare: sampler({ compare: 'greater-equal' }) },
        uniforms: {
          shadow_samples: u32(samples),
          shadow_distance: f32(input('shadow.cascades.distance'), 'm'),
          ...(soft && { shadow_sun_radius: f32(input('sun.angularRadius'), 'rad') }),
        },
        code: visibilityCode({ soft, rotate, maximum: options.maximumPenumbra, bounded }),
      }),
      module('shadow.cascadeColors', {
        description: 'Tints the cascades for a debug view.',
        uses: ['frame.position', 'shadow.cascadeLookup', 'sun.visibility', 'gbuffer.surface'],
        code: wgsl`
          fn shadow_tint(uv: vec2f, depth: f32) -> vec3f {
            if (depth == 0.0) { return vec3f(0.05); }
            let p = frame_position(uv, depth);
            let turn = f32(shadow_cascade(p)) * 0.21;
            let hue = saturate(abs(fract(turn + vec3f(0.0, 0.667, 0.333)) * 6.0 - 3.0) - 1.0);
            let tint = select(vec3f(0.5), 0.35 + 0.65 * hue, shadow_cascade(p) < SHADOW_CASCADES);
            let n = gbuffer_load(vec2i(uv * view.renderSize)).normal;
            return tint * (0.3 + 0.7 * sun_visibility(p, n));
          }
        `,
      }),
      debugView('shadow.byCascade', {
        description: 'Colours each pixel by the cascade that counts most there; grey has none.',
        resource: 'scene.depth',
        show: 'shadow_tint(uv, value.x)',
        uses: ['shadow.cascadeColors'],
      }),
      ...Array.from({ length: count }, (_, i) =>
        debugView(`shadow.cascade${i}`, {
          description: `Shadow map of cascade ${i}: bright is near the sun, blue is empty.`,
          resource: 'shadow.cascades',
          layer: i,
          show: 'select(vec3f(value.x), vec3f(0.1, 0.2, 0.5), value.x == 0.0)',
        }),
      ),
    ]
  },
})

type Options = Readonly<{ cache: boolean; lod: 'camera' | 'finest' }>
/** Everything that draws one cascade. */
function cascade(i: number, { cache, lod }: Options) {
  const id = `shadow.cascade${i}`
  const when = (what: string) => input(`${id}.${what}`)
  const common = { planes: input(`${id}.planes`), levels: lod, pad: 1 } as const
  const casts = instanceFlag.castShadow
  const target = { resource: 'shadow.cascades', layer: i } as const
  const draws = (name: string, run: string, flags: { without?: number; flags: number }) =>
    cullInstances({ id: `${id}.${name}`, when: when(run), ...common, ...flags })
  if (!cache) {
    const list = draws('all', 'update', { flags: casts })
    return {
      shared: [
        ...list.shared,
        ...drawCasters({
          id,
          module: caster,
          list,
          depth: { ...target, stage: 'moving', clear: 0 },
          inputs: id,
          when: when('update'),
          parallel: true,
        }),
      ],
      compute: list.compute,
      host: list.host,
    }
  }
  const still = draws('still', 'still', { flags: casts, without: instanceFlag.dynamic })
  const moving = draws('moving', 'moving', { flags: casts | instanceFlag.dynamic })
  return {
    shared: [
      ...still.shared,
      ...moving.shared,
      ...drawCasters({
        id: `${id}.still`,
        module: caster,
        list: still,
        depth: { resource: 'shadow.still', layer: i, clear: 0 },
        inputs: id,
        when: when('still'),
        parallel: true,
      }),
      pass.copy(`${id}.copy`, {
        description: 'Starts from the casters that stand still.',
        from: 'shadow.still',
        to: 'shadow.cascades',
        reads: [read('shadow.still', { layer: i })],
        writes: [write('shadow.cascades', { layer: i, stage: 'still' })],
        when: when('update'),
      }),
      ...drawCasters({
        id: `${id}.moving`,
        module: caster,
        list: moving,
        depth: { ...target, stage: 'moving' },
        inputs: id,
        when: when('moving'),
        parallel: true,
      }),
    ],
    compute: [...still.compute, ...moving.compute],
    host: [...still.host, ...moving.host],
  }
}

const visibilityCode = (
  options: Readonly<{ soft: boolean; rotate: boolean; maximum: number; bounded: boolean }>,
) => wgsl`
  /** Share of the sun that one cascade lets through to a point of a surface. */
  fn shadow_filter(cascade: u32, p: vec3f, normal: vec3f, spin: f32) -> f32 {
    // half width of the map (m), range of its depth (m), width of a texel (m)
    let scale = u.shadow_scales[cascade];
    let to_map = u.shadow_matrices[cascade];
    let texel = scale.z;
    var n = (to_map * vec4f(normal, 0.0)).xyz * vec3f(scale.x, scale.x, scale.y);
    // A leaf that is lit from behind must not lie in its own shadow.
    let side = select(-1.0, 1.0, n.z >= 0.0);
    n *= side;
    // Bilinear comparison reaches one texel along each axis. Along the normal, this much lifts the
    // point above everything that its own surface can hold there, at any angle.
    let lift = 1.05 * texel * (abs(n.x) + abs(n.y)) + 0.05 * texel;
    let place = to_map * vec4f(p + normal * (side * lift), 1.0);
    let uv = place.xy * vec2f(0.5, -0.5) + 0.5;
    // Height of the surface towards the sun, in metres per metre across the map.
    let slope = -n.xy / max(n.z, 0.02);
    let metre = vec2f(0.5, -0.5) / scale.x;
    var radius = 1.5 * texel;
    ${options.soft ? softCode(options.maximum, options.bounded) : ''}
    var light = 0.0;
    for (var k = 0u; k < u.shadow_samples; k++) {
      let offset = shadow_disc(k, u.shadow_samples, spin) * radius;
      // Only what lies above the surface and nearer to the sun than the point can hide it.
      let above = max(dot(slope, offset), 0.0) / scale.y;
      light += textureSampleCompareLevel(
        shadow_map, shadow_compare, uv + offset * metre, cascade, place.z + above);
    }
    return light / f32(u.shadow_samples);
  }
  fn sun_visibility(p: vec3f, n: vec3f) -> f32 {
    let away = length(p);
    if (away >= u.shadow_distance) { return 1.0; }
    let spin = ${options.rotate ? 'shadow_spin(p)' : '0.0'};
    // Counting the shade and not the light leaves an open place at exactly 1.
    var shade = 0.0;
    var rest = 1.0;
    for (var i = 0u; i < SHADOW_CASCADES; i++) {
      let weight = rest * shadow_weight(i, p);
      if (weight <= 0.0) { continue; }
      shade += weight * (1.0 - shadow_filter(i, p, n, spin));
      rest -= weight;
      if (rest < 0.004) {
        // The cascades so far speak for the rest.
        shade /= 1.0 - rest;
        break;
      }
    }
    return 1.0 - shade * (1.0 - smoothstep(0.9, 1.0, away / u.shadow_distance));
  }
`
const softCode = (maximum: number, bounded: boolean) => wgsl`
  // Percentage closer soft shadows, Fernando 2005, for a light at infinity: the penumbra is as wide
  // as the sun seen from the point, times the distance to the caster.
  {
    let spread = tan(u.shadow_sun_radius);
    let widest = ${maximum.toFixed(1)} * texel;
    let search = clamp(spread * scale.w, 2.0 * texel, widest);
    let texels = vec2f(textureDimensions(shadow_depth, 0));
    ${bounded ? skipLit : ''}var height = 0.0;
    var found = 0.0;
    for (var k = 0u; k < u.shadow_samples; k++) {
      // Even in radius, so that near casters, whose cone is narrow, are not missed.
      let share = (f32(k) + 0.5) / f32(u.shadow_samples);
      let offset = shadow_disc(k, u.shadow_samples, spin) * (sqrt(share) * search);
      let at = clamp(vec2i((uv + offset * metre) * texels), vec2i(0), vec2i(texels) - 1);
      let above = (textureLoad(shadow_depth, at, cascade, 0) - place.z) * scale.y;
      // A caster beside the cone of rays to the sun hides none of it.
      if (above > max(dot(slope, offset), 0.0) && length(offset) <= above * spread + 1.5 * texel) {
        height += above;
        found += 1.0;
      }
    }
    radius = clamp(height / max(found, 1.0) * spread, radius, widest);
  }
`
