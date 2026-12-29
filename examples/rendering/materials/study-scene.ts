import { standardMaterial } from '@everlight/rendering/material'
import {
  axisRotation,
  lookAt,
  planeMesh,
  sceneHost,
  type RenderScene,
  type Surface,
  type TextureData,
  type Vec3,
} from '@everlight/rendering/host'
import { studio } from './studio'

/** Only quantized display inputs go into the browser bundle for one candidate. */
export type WallMaps = Readonly<{
  textures: readonly (Omit<TextureData, 'pixels'> & { pixels: string })[]
  slots: NonNullable<Surface['textures']>
}>

/** One dry, nonmetallic XY chart at fixed manual exposure. The bitangent points toward smaller
 * image v, so both the scan and the generated GL normals retain their original green channel. */
export function wallStudy(
  maps: WallMaps,
  angle: 0 | 45 | 75 = 0,
  light: 'sun' | 'studio' | 'opposed' = 'sun',
): RenderScene {
  const radians = (angle * Math.PI) / 180
  const eye: Vec3 = [1.6 * Math.sin(radians), 0, 1.6 * Math.cos(radians)]
  return {
    document: studio('materials.study', standardMaterial('wall')),
    world: {
      id: 'wall study',
      revision: 1,
      meshes: [planeMesh('coupon', { width: 1.15, depth: 1.15 })],
      textures: maps.textures.map((texture) => ({
        ...texture,
        pixels: Uint8Array.from(atob(texture.pixels), (x) => x.charCodeAt(0)),
      })),
      surfaces: [{ id: 'finish', program: 'wall', textures: maps.slots, metallic: 0, occlusion: 0 }],
      instances: [
        {
          id: 'coupon',
          surface: 'finish',
          mesh: 'coupon',
          position: [0, 0, 0],
          rotation: axisRotation([1, 0, 0], Math.PI / 2),
        },
      ],
      lights:
        light === 'studio'
          ? []
          : [
              {
                id: 'key',
                kind: 'directional',
                direction: [0, ((light === 'sun' ? -1 : 1) * Math.sqrt(3)) / 2, -0.5],
                color: [1, 1, 1],
                illuminance: 60000,
              },
            ],
      environment: {},
    },
    camera: {
      position: eye,
      rotation: lookAt(eye, [0, 0, 0]),
      near: 0.05,
      fov: 0.65,
      aperture: 11,
      shutter: 1 / 125,
      iso: 100,
    },
    size: [1024, 1024],
    modules: [sceneHost()],
  }
}
