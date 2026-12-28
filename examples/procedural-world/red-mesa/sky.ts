import { render } from '@everlight/rendering'
import { sceneData, sceneHost, type Light } from '@everlight/rendering/host'
import {
  frame,
  environmentSlots,
  surfaces,
  geometry,
  standardMaterial,
  terrainMaterial,
  groundDocument,
  lightingSlots,
  surfaceShading,
  deferredLighting,
  skySlots,
  atmosphere,
  cloudLayer,
  cloudShadows,
  cloudView,
  cloudDome,
  cloudHost,
  imageBasedLighting,
  skyComposite,
  cascadedShadows,
  terrainShadows,
  shadowMask,
  contactShadows,
  layeredGlass,
  bilinearResolve,
  toneMapping,
  present,
  shadowHost,
  terrainHost,
  clusteredLights,
} from '@everlight/rendering/features'
import {
  defineMaterial,
  field,
  color,
  point,
  surface,
  layer,
  shading,
} from '@everlight/rendering/material'

const at = point.world()
const ledges = field.ridged({ at: point.stretch(at, [0.22, 2, 0.22]), size: 28, octaves: 6, seed: 47 })
const stain = field.fbm({ at, size: 85, octaves: 6, seed: 53 })
const grit = field.fbm({ at, size: 1.4, octaves: 5, seed: 73 })
const rock = surface.of({
  color: color.ramp(field.add(ledges, field.multiply(stain, 0.45)), [
    [0.22, color.hex('#693b2d')],
    [0.65, color.hex('#aa5b3a')],
    [0.85, color.hex('#c08059')],
    [1.1, color.hex('#884632')],
  ]),
  relief: ledges,
  depth: 2.6,
  roughness: 0.92,
})
const dust = surface.of({
  color: color.ramp(field.add(stain, field.multiply(grit, 0.42)), [
    [-0.55, color.hex('#80513d')],
    [-0.17, color.hex('#af7950')],
    [0.15, color.hex('#c49769')],
    [0.5, color.hex('#a68555')],
  ]),
  relief: grit,
  depth: 0.075,
  roughness: 0.97,
})
const sandstone = terrainMaterial(
  defineMaterial(
    'mesa',
    surface.layers(
      rock,
      layer(
        dust,
        field.smooth(field.add(surface.facing(surface.below()), field.multiply(stain, 0.1)), 0.73, 0.94),
      ),
    ),
  ),
)
export const sky = render.define(
  'RedMesa',
  sceneData({ textureSize: 512 }),
  frame(),
  environmentSlots(),
  surfaces(),
  geometry({ occlusion: false }),
  standardMaterial('standard', { doubleSided: true }),
  standardMaterial('lit', { emissive: true, doubleSided: true }),
  defineMaterial('coat', surface.with(surface.standard(), { shading: shading.clearCoat(0.8, 2 / 15) }), {
    doubleSided: true,
  }),
  standardMaterial('pane', { transparent: true, doubleSided: true }),
  groundDocument(
    { size: [2049, 2049], quads: 32, refinement: 5, filter: 'linear', relief: 1 },
    {
      space: 'basin',
      revision: 1,
      centerXZ: [0, 0],
      stepM: 0.125,
      cells: 240,
      edgeCells: 8,
      protectedRadiusM: 13,
    },
  ),
  sandstone,
  lightingSlots(),
  surfaceShading(),
  deferredLighting(),
  clusteredLights(),
  skySlots(),
  atmosphere(),
  cloudLayer({ bottom: 1800, top: 4200, kind: 0.6, variety: 0.5, spread: 9000 }),
  cloudShadows(),
  cloudView(),
  cloudDome(),
  imageBasedLighting({ rate: 2 }),
  skyComposite(),
  cascadedShadows({ count: 4, resolution: 1024, distance: 4600, nearest: 22 }),
  terrainShadows({ cascades: 4 }),
  contactShadows({ length: 0.24, thickness: 0.04 }),
  shadowMask(),
  layeredGlass(),
  bilinearResolve(),
  toneMapping(),
  present(),
)
export function modules() {
  return [
    sceneHost(),
    cloudHost(),
    terrainHost({ material: 'mesa' }),
    shadowHost({ changes: ['terrain.casters.changes'] }),
  ]
}
export function sunlight(sunset: boolean): Light {
  const angle = ((sunset ? 5 : 34) * Math.PI) / 180,
    azimuth = ((sunset ? -66 : 24) * Math.PI) / 180
  return {
    id: 'sun',
    kind: 'directional',
    illuminance: 128000,
    color: [1, 1, 1],
    direction: [
      -Math.cos(azimuth) * Math.cos(angle),
      -Math.sin(angle),
      -Math.sin(azimuth) * Math.cos(angle),
    ],
  }
}
