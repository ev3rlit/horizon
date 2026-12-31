/** D06 control room as a single RenderScene for the preview and the production integrator.
 * @module
 */
import { render } from '@everlight/rendering'
import * as f from '@everlight/rendering/features'
import { sceneData, lookAt, type Mesh, type RenderScene } from '@everlight/rendering/host'
import { room } from '../room'
import { shapes } from '../kit'

const openings = { red: undefined, white: '벽 색 교체', closed: '채광창 여닫기' } as const

// Two real one-sided triangles. +X cross +Z points down into the court.
// Keep the chosen corner in the instance's double-precision translation.
const source: Mesh = {
  id: 'window',
  positions: Float32Array.of(0, 0, 0, 3.8, 0, 0, 3.8, 0, 5.5, 0, 0, 5.5),
  normals: Float32Array.of(0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0),
  indices: Uint32Array.of(0, 1, 2, 0, 2, 3),
}

/** Freeze the opening pose of the diffuse D06 control, keeping gallery instance IDs and order. */
export function roomFrame(variant: keyof typeof openings): RenderScene {
  const frame = room.create()({ time: 0, dt: 0, keys: new Set(), action: openings[variant] })
  const meshes = new Map([...shapes(), ...(frame.meshes ?? [])].map((m) => [m.id, m]))
  const document = render.define(
    'room.diffuse',
    sceneData({ textureSize: 4 }),
    f.frame(),
    f.environmentSlots(),
    f.surfaces(),
    f.geometry(),
    f.standardMaterial('matte', { doubleSided: true }),
    f.standardMaterial('emitter', { emissive: true }),
    f.lightingSlots(),
    f.surfaceShading(),
    f.deferredLighting({ ambient: false }),
    f.bilinearResolve(),
    f.toneMapping(),
    f.present(),
  )
  return {
    document,
    camera: {
      position: frame.eye,
      rotation: lookAt(frame.eye, frame.target),
      near: 0.055,
      fov: frame.fov!,
    },
    size: [128, 72],
    world: {
      id: 'room',
      revision: 0,
      environment: {},
      lights: [],
      textures: [],
      meshes: [...meshes.values(), source],
      surfaces: [
        ...frame.surfaces.map(({ id, baseColor }) => ({
          id,
          program: 'matte',
          baseColor,
          metallic: 0,
          roughness: 1,
        })),
        {
          id: source.id,
          program: 'emitter',
          baseColor: [0, 0, 0, 1],
          metallic: 0,
          roughness: 1,
          emissive: [5, 5, 5],
        },
      ],
      instances: [
        ...frame.instances,
        { id: source.id, surface: source.id, mesh: source.id, position: [-3, 5.6, -3.1] },
      ],
    },
  }
}
