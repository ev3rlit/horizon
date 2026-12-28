import { render } from '@everlight/rendering'
import { type Device } from '@everlight/rendering/device'
import * as f from '@everlight/rendering/features'
import {
  bindFarScene,
  withFarScene,
  lookAt,
  boxMesh,
  createRenderer,
  sceneData,
  sceneHost,
  type Camera,
  type RenderWorld,
  type OwnerTable,
  type FarSceneInputs,
} from '@everlight/rendering/host'
import { comparison } from './comparison'
export const camera: Camera = {
  position: [0, 3, 12],
  rotation: lookAt([0, 3, 12], [0, 3, 0]),
  near: 0.1,
  fov: 1,
}
export function foundation() {
  return render.define(
    'valley',
    sceneData({ textureSize: 4 }),
    f.frame(),
    f.environmentSlots(),
    f.surfaces(),
    f.standardMaterial(),
    f.geometry({ occlusion: true, minimumPixels: 0 }),
    f.lightingSlots(),
    f.surfaceShading(),
    f.deferredLighting(),
    f.imageBasedLighting(),
    f.skyBackground(),
    f.temporalResolve(),
    f.simpleToneMap(),
    f.present(),
    f.farOcclusion(),
  )
}
export const world: RenderWorld = {
  id: 'valley',
  revision: 1,
  meshes: [boxMesh('stone')],
  textures: [],
  surfaces: [{ id: 'stone', program: 'standard', baseColor: [0.55, 0.36, 0.23, 1] }],
  instances: [{ id: 'near', mesh: 'stone', surface: 'stone', position: [0, 1.35, 4] }],
  environment: {},
  lights: [
    {
      id: 'sun',
      kind: 'directional',
      direction: [0.36, -0.8, -0.48],
      color: [1, 0.94, 0.84],
      illuminance: 44000,
    },
  ],
}
export async function openValley(
  device: Device,
  size: readonly [number, number],
  inputs: FarSceneInputs = comparison(camera, 'standard', 0, true),
  initial: Camera = camera,
  retain = false,
) {
  let table: Readonly<OwnerTable> = new Map()
  const doc = withFarScene(foundation(), inputs)
  const binding = bindFarScene(device, doc, {
    ...inputs,
    observe: (id, t) => {
      if (id === 'main') table = t
      inputs.observe?.(id, t)
    },
  })
  const renderer = createRenderer({
    device,
    execution: inputs.execution,
    modules: [sceneHost(), binding.module],
  })
  const view = await renderer.view({ world, document: doc, camera: initial, size, id: 'main', retain })
  let extra: typeof view | undefined
  return {
    view,
    binding,
    table: () => table,
    async frame(t: number, eye: Camera = initial, aux?: Camera, current = world) {
      await view.update({ world: current, camera: eye })
      if (aux && !extra)
        extra = await renderer.view({
          world: current,
          document: doc,
          camera: aux,
          size,
          id: 'aux',
          retain,
        })
      else if (aux && extra) await extra.update({ world: current, camera: aux })
      if (!aux && extra) {
        extra.dispose()
        extra = undefined
      }
      const views = extra ? [view, extra] : [view]
      return binding.render(views, current, t, 1 / 60, t === 0, aux ? [eye, aux] : [eye], size)
    },
    dispose() {
      binding.dispose()
      renderer.dispose()
    },
  }
}
