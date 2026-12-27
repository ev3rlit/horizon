import { render } from '@everlight/rendering'
import type { RenderScene } from '@everlight/rendering/host'
import { color, defineMaterial, surface } from '@everlight/rendering/material'
import { fields, gridOf, rasterizeField, terrainMaterial } from '@everlight/rendering/features'
import { cloudLayer, cloudShadows, cloudView, cloudDome } from '@everlight/rendering/features'
import { spectralWaves, windSea, waterMesh, foamPattern, waterShading } from '@everlight/rendering/features'
import { temporalResolve } from '@everlight/rendering/features'
import { waterScene, type Stage } from './stage'

/** Keep the water, light and camera fixed when comparing the shore with open water. */
export function shoreInput(ground: boolean): Stage {
  const stage: Stage = {
    id: 'shore',
    sky: [cloudLayer(), cloudShadows(), cloudView(), cloudDome()],
    water: [
      spectralWaves({ systems: [windSea({ wind: [4.2, 1.5], fetch: 30000 })] }),
      waterMesh(),
      foamPattern(),
      waterShading(),
    ],
    environment: { 'weather.cloudCoverage': 0.4, 'weather.wind': [8, 0, 3] },
    sun: { elevation: 14 },
    eye: [-12, 3, 0],
    look: { azimuth: 0, pitch: -6 },
  }
  if (!ground) return stage
  const heights = rasterizeField(
    fields.multiply(fields.coordinate('x'), -0.08),
    gridOf({ size: [512, 512], spacing: 2 }),
  )
  const material = terrainMaterial(defineMaterial('darkSand',
    surface.of({ color: color.rgb(0.025, 0.022, 0.02), roughness: 0.84 }),
  ))
  return { ...stage, ground: { heights, material } }
}

/** Change only the resolve feature, preserving the scene's camera, world and host modules. */
export function makeShore(options: { ground: boolean, resolve: 'bilinear' | 'temporal' }): RenderScene {
  const base = waterScene(shoreInput(options.ground))
  if (options.resolve === 'bilinear') return base
  const document = render.define('shore', base.document,
    render.remove('resolve.bilinear', 'feature'), temporalResolve(),
  )
  return { ...base, document }
}
