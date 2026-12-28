import { desertCamera, desertShader, desertWorld } from './desert'
import { structureCamera, structureShader, structureWorld } from './structure'
import { scanDocument } from './render'
import { filmDocument } from './film'
import { foundry, ash } from './filmSurfaces'

export const scans = [
  {
    id: 'structure',
    name: '거대 구조물',
    duration: 12,
    world: structureWorld,
    camera: structureCamera,
    document: scanDocument('structure', structureShader),
    film: filmDocument('structure', foundry),
  },
  {
    id: 'desert',
    name: '검은 사막',
    duration: 12,
    world: desertWorld,
    camera: desertCamera,
    document: scanDocument('desert', desertShader),
    film: filmDocument('desert', ash),
  },
] as const
export type Shot = 0 | 1
