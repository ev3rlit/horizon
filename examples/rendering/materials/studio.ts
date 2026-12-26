/** A neutral room to look at materials in: an even sky with a bright window, and one sun. */
import {
  bilinearResolve,
  clusteredLights,
  deferredLighting,
  environmentSlots,
  frame,
  frameDebug,
  geometry,
  imageBasedLighting,
  lightingSlots,
  present,
  simpleToneMap,
  skyBackground,
  surfaces,
  surfaceShading,
} from '@everlight/rendering/features'
import { sceneData } from '@everlight/rendering/host'
import { feature, module, render, wgsl, type DocumentPart } from '@everlight/rendering'

const sky = feature(
  'studio.sky',
  { category: 'sky', description: 'Grey light from above and a large window to the left.' },
  module('studio.sky', {
    description: 'Fills the sky.',
    fills: 'sky.radiance',
    code: wgsl`
      fn sky_radiance(direction: vec3f, roughness: f32) -> vec3f {
        let even = mix(1800.0, 5200.0, smoothstep(-0.4, 0.9, direction.y));
        // Its edge blurs as far as the surface that reflects it is rough.
        let soft = 0.06 + 0.5 * roughness;
        let at = vec2f(dot(direction, vec3f(0.6, 0.0, 0.8)), direction.y - 0.45);
        let inside = smoothstep(soft, -soft, abs(at.x) - 0.32) * smoothstep(soft, -soft, abs(at.y) - 0.28);
        return vec3f(even + inside * 16000.0 * step(0.0, dot(direction, vec3f(-0.8, 0.0, 0.6))));
      }
    `,
  }),
)
/** Everything between a world and the screen. Materials are the parts that are still missing. */
export const studio = (id: string, ...parts: readonly DocumentPart[]) =>
  render.define(
    id,
    sceneData({ textureSize: 1024 }),
    frame(),
    environmentSlots(),
    surfaces(),
    geometry(),
    lightingSlots(),
    surfaceShading(),
    deferredLighting(),
    clusteredLights(),
    imageBasedLighting(),
    sky,
    skyBackground(),
    bilinearResolve(),
    simpleToneMap(),
    present(),
    frameDebug(),
    ...parts,
  )
