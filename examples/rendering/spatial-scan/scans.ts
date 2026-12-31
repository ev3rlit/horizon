import { desertCamera, desertShader, desertWorld } from './desert'
import { structureCamera, structureShader, structureWorld } from './structure'
import { scanDocument } from './render'
import { filmDocument } from './film'
import { foundry, ash } from './filmSurfaces'
import { scanChoices } from './choices'

export const scans = [
  {
    id: 'structure',
    name: scanChoices[0].title,
    duration: 12,
    world: structureWorld,
    camera: structureCamera,
    document: scanDocument('structure', structureShader),
    film: filmDocument('structure', foundry),
  },
  {
    id: 'desert',
    name: scanChoices[1].title,
    duration: 12,
    world: desertWorld,
    camera: desertCamera,
    document: scanDocument('desert', desertShader),
    film: filmDocument('desert', ash),
  },
] as const
export type Shot = 0 | 1
