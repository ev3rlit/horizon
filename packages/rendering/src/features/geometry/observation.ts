import { texture, write } from '../../ir/build'
import { defineFeature } from '../../ir/feature'
import { listOfSelection } from '../common/culling'
import { drawInstances } from './draw'

/** Observe the nearest opaque triangle and its unlit material on the camera's hardware draw list.
 * Use an unjittered view without LOD transitions, virtual rasterization or impostors.
 * Capture the float targets before the next frame. Misses have a zero first component.
 */
export const surfaceObservation = defineFeature({
  id: 'geometry.observation',
  category: 'geometry',
  parameters: {},
  description: 'Unpacked surface data at hardware raster sample positions.',
  build: () => [
    texture('geometry.hit', {
      description: 'Source instance index plus one, distance in metres, roughness, metallic.',
      format: 'rgba32float',
    }),
    texture('geometry.reflectance', {
      description: 'Linear base colour and alpha before lighting.',
      format: 'rgba32float',
    }),
    {
      ...drawInstances('geometry.observe', {
        description: 'Read the visible triangle at the same depth as the opaque pass.',
        list: listOfSelection('geometry.seen'),
        set: 'opaque',
        depth: { resource: 'scene.depth', stage: 'opaque', write: false, compare: 'equal' },
        writes: [
          write('geometry.hit', { as: 'hit', clear: [0, 0, 0, 0] }),
          write('geometry.reflectance', { as: 'base', clear: [0, 0, 0, 0] }),
        ],
        cut: true,
        fades: false,
        shade: `return Out(
        vec4f(f32(in.instance + 1u), length(in.place), surface.roughness, surface.metallic),
        vec4f(surface.albedo, surface.alpha),
      );`,
      }),
      effect: true,
    },
  ],
})
