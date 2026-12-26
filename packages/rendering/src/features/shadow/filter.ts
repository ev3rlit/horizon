import type { Module, Slot } from '../../ir/types'
import { module, slot, wgsl } from '../../ir/build'

/** Makes the module `<id>` with the functions `<name>_disc` and `<name>_spin`. Every feature has its
 * own, so that each works without the others. */
export const patternModule = (id: string, name: string): Module =>
  module(id, {
    description: 'Points on a disc and the noise that turns them.',
    code: wgsl`
    /** Point k of count on the unit disc, evenly spread (Vogel 1979). */
    fn ${name}_disc(k: u32, count: u32, spin: f32) -> vec2f {
      let angle = f32(k) * 2.39996323 + spin;
      return sqrt((f32(k) + 0.5) / f32(count)) * vec2f(cos(angle), sin(angle));
    }
    /** An angle for the pixel that shows a point: interleaved gradient noise, Jimenez 2014. */
    fn ${name}_spin(p: vec3f) -> f32 {
      let clip = view.stableViewProjection * vec4f(p, 1.0);
      let pixel = floor((clip.xy / max(clip.w, 1e-6) * vec2f(0.5, -0.5) + 0.5) * view.renderSize);
      return 6.2831853 * fract(52.9829189 * fract(dot(pixel, vec2f(0.06711056, 0.00583715))));
    }
  `,
  })

/** Tells contact shadows what they have to find. Cascades and contact shadows both declare it, so
 * that each works without the other. */
export const blindSlot: Slot = slot('shadow.blind', {
  description: 'Distance from a point, m, within which the shadow map may miss a caster.',
  signature: 'fn shadow_blind(p: vec3f) -> f32',
  fallback: 'return 1e6;',
  space: 'world',
})
