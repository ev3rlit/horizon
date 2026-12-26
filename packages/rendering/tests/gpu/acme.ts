/** A package outside of the engine: it knows only the published entries of `@everlight/rendering`,
 * and has to reach everything that the features of the engine can do. */
import {
  u32,
  cycle,
  debugView,
  defineFeature,
  extend,
  extent,
  f32,
  input,
  lever,
  lifetime,
  material,
  module,
  override,
  parameter,
  pass,
  read,
  slot,
  texture,
  buffer,
  update,
  vec3f,
  wgsl,
  write,
  compose,
} from '@everlight/rendering'
import { simpleToneMap } from '@everlight/rendering/features'
import type { HostModule } from '@everlight/rendering/host'

export const pointsAt = (t: number) => [
  [8, 8, 0, 2],
  [20 + Math.round(t * 60), 12, 0, 3],
  [40, 24, 0, 5],
]
/** A host operation and inputs, with the same HostModule the engine's own scene uses. */
export const acmeHost: HostModule = {
  id: 'acme',
  inputs: {
    'acme.points.count': () => 3,
    'acme.tint': () => [0.25, 0.5, 1],
  },
  operations: {
    'acme.upload': (context) => {
      const data = new Float32Array(pointsAt(context.time).flat())
      context.writeBuffer('acme.points', 0, data)
      context.measure('acme.uploads', 1)
    },
  },
}

/** Declares a slot of its own, a host pass, a slow cycle, a lever and a debug view. */
export const radar = defineFeature({
  id: 'acme.radar',
  category: 'overlay',
  description: 'Points from the CPU, spread by a falloff that others can replace.',
  parameters: { gain: parameter.number(2, 'Brightness.', { minimum: 0, maximum: 10 }) },
  build: ({ gain }) => [
    slot('acme.falloff', {
      description: 'Share of a point at a distance.',
      signature: 'fn acme_falloff(d: f32, r: f32) -> f32',
      fallback: 'return select(0.0, 1.0, d <= r);',
    }),
    buffer('acme.points', {
      struct: 'AcmePoint',
      fields: { place: 'vec3f', radius: 'f32' },
      count: input('acme.points.count'),
      lifetime: lifetime.external('view'),
    }),
    pass.host('acme.upload', { operation: 'acme.upload', writes: [write('acme.points')] }),
    texture('acme.map', {
      format: 'rgba16float',
      size: extent.fixed(64, 32),
      lifetime: lifetime.frame(),
    }),
    texture('acme.slow', { format: 'r32float', size: extent.fixed(4, 4) }),
    cycle('acme.slow', { update: update.frequency(10) }),
    pass.image('acme.slow', {
      cycle: 'acme.slow',
      writes: [write('acme.slow', { as: 'v' })],
      uniforms: { t: f32(input('time.seconds'), 's') },
      program: 'fn kernel(id: vec3u) -> Out { return Out(vec4f(floor(u.t * 10.0 + 0.001))); }',
    }),
    pass.image('acme.map', {
      reads: [read('acme.points', { as: 'points' }), read('acme.slow', { as: 'slow' })],
      writes: [write('acme.map', { as: 'color' })],
      uniforms: {
        count: u32(input('acme.points.count')),
        gain: f32(gain),
        tint: vec3f(input('acme.tint')),
      },
      program: {
        uses: ['acme.falloff'],
        code: wgsl`
          fn kernel(id: vec3u) -> Out {
            var sum = 0.0;
            for (var i = 0u; i < u.count; i++) {
              let p = points[i];
              sum += acme_falloff(distance(vec2f(id.xy), p.place.xy), p.radius);
            }
            return Out(vec4f(u.tint * sum * u.gain, textureLoad(slow, vec2i(0), 0).r));
          }`,
      },
    }),
    pass.image('acme.overlay', {
      reads: [read('acme.map', { as: 'map' })],
      writes: [
        write('display.color', {
          as: 'color',
          stage: 'overlay',
          mode: 'modify',
          blend: 'premultiplied',
        }),
      ],
      uniforms: { opacity: f32(1) },
      program: wgsl`
        fn kernel(id: vec3u) -> Out {
          let at = id.xy / 4u;
          if (any(at >= vec2u(64u, 32u))) { return Out(vec4f(0.0)); }
          let v = saturate(textureLoad(map, vec2i(at), 0).rgb);
          return Out(vec4f(v, 0.6) * u.opacity);
        }`,
    }),
    lever('acme.opacity', {
      description: 'Opacity of the overlay.',
      controls: { kind: 'uniform', pass: 'acme.overlay', name: 'opacity' },
      levels: [0, 1],
    }),
    debugView('acme.view', { description: 'The map alone.', resource: 'acme.map', show: 'value.rgb' }),
  ],
})
/** Fills the slot of the other feature from a feature that it does not know. */
export const softRadar = defineFeature({
  id: 'acme.soft',
  category: 'overlay',
  description: 'Soft points.',
  parameters: {},
  build: () =>
    module('acme.soft', {
      description: 'Linear falloff.',
      fills: 'acme.falloff',
      uniforms: { softness: f32(1) },
      code: 'fn acme_falloff(d: f32, r: f32) -> f32 { return max(0.0, 1.0 - d / (r * u.softness)); }',
    }),
})
export const stripes = material('plain', {
  sets: ['opaque'],
  modules: [
    module('acme.stripes', {
      description: 'Stripes over the mesh.',
      fills: 'material.surface',
      code: wgsl`
        fn material_surface(p: vec3f, base: vec3f) -> vec3f {
          return base * select(0.2, 1.0, fract(p.y * 5.0) < 0.5);
        }`,
    }),
  ],
})
export const invertedToneMap = extend(
  simpleToneMap({ white: 8 }),
  override(
    module('display.srgb', {
      description: 'Not sRGB, but a square root.',
      code: 'fn display_encode(c: vec3f) -> vec3f { return sqrt(c); }',
    }),
  ),
)
export const kit = compose(radar(), softRadar(), override(stripes), override(invertedToneMap))
