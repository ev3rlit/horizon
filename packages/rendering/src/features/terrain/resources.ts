import { defineFeature } from '../../ir/feature'
import { slot } from '../../ir/build'
import { fieldSlot } from '../field'

/** Name of the raster with the heights of the terrain, m. `fieldHost` supplies it. */
export const heightsId = 'terrain.heights'
export type TerrainFilter = 'linear' | 'cubic'

/** Declares what is known about the ground at any place, so that features can ask for it without a
 * terrain being there. */
export const terrainSlots = defineFeature({
  id: 'terrain.slots',
  category: 'terrain',
  description: 'Height, normal, detail and deformation of the ground, for whoever stands on it.',
  parameters: {},
  build: () => [
    fieldSlot('terrain.height', {
      description: 'Height of the ground relative to the camera, far below where there is none.',
      unit: 'm',
      range: [-20000, 20000],
      fallback: -1e9,
    }),
    slot('terrain.normal', {
      description: 'Unit normal of the ground without small details.',
      signature: 'fn terrain_normal(p: vec2f) -> vec3f',
      fallback: 'return vec3f(0.0, 1.0, 0.0);',
      space: 'world-xz',
      fieldMeaning: {
        quantity: 'terrain.normal',
        width: 3,
        unit: 'unspecified',
        space: 'world-xz',
        range: [-1, 1],
      },
    }),
    fieldSlot('terrain.detail', {
      description: 'Relief finer than the samples, added to the ground near the camera.',
      unit: 'm',
      range: [-1000, 1000],
    }),
    fieldSlot('surface.deformation', {
      description:
        'What pressed on the ground: change of height (m), compression, disturbance, exposure.',
      width: 4,
      range: [-1000, 1000],
    }),
  ],
})
