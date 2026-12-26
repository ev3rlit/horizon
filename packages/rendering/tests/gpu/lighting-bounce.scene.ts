/** A closed white room that glows evenly: each capture finds one more bounce. */
import type { RenderScene } from '../../src/host'
import { reflectionProbes, standardMaterial } from '../../src/features'
import base, { asker } from './lighting-probe.scene'
import { roomWorld, walls } from './lighting-room.world'
import { lit, testSky } from './lighting.world'

export const [bounces, own] = [3, 500]
export default {
  ...base,
  document: lit(
    'lighting.bounce',
    testSky,
    reflectionProbes({ count: 1, faces: 3, bounces }),
    standardMaterial('glowing', { emissive: true }),
    asker,
  ),
  world: roomWorld(
    [
      {
        ...{ id: 'white', program: 'glowing', baseColor: [1, 1, 1, 1], roughness: 1, metallic: 0 },
        emissive: [own, own, own],
      },
    ],
    walls(new Array<string>(6).fill('white')),
  ),
} satisfies RenderScene
