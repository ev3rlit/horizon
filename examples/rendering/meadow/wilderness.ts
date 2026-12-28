import type { Device } from '@everlight/rendering/device'
import { createRenderer, type HostContext } from '@everlight/rendering/host'
import { lens, type Pose } from './camera'
import { flight } from './flight'
import { survey } from './land'
import { optics } from './optics'
import { patchSet } from './patches'
import { extended, meadow, type Reach } from './planting'
import { grassland, habitat, world } from './scene'

/** D21 VAST WILDERNESS combines dense vegetation instancing, grass LOD, forest culling
 * and incremental uploads in a native-resolution landscape. */
export function wilderness(
  skeleton: Float32Array,
  options: { reach: Reach; compute: boolean; layers?: boolean; heights: number[]; sunlight: boolean },
) {
  const land = survey(meadow.seed)
  const count = land.trees.length / 4
  const cover = extended(options.reach)
  const cells = patchSet(land, cover, skeleton)
  const fly = flight(land, cells.stands)
  const focus = optics()
  const state = {
    optics: { generation: 0, cache: 0, fixed: 0 },
    heights: options.heights,
    sunlight: options.sunlight,
    eye: [0, 0, 0, 0],
    facing: [1, 0, 1, 0],
  }
  function cameraAt(pose: Pose, time: number, wind: number, sunlight: boolean) {
    const camera = lens(pose, land)
    state.sunlight = sunlight
    state.optics = focus(pose)
    state.eye = [pose.x, camera.position[1], pose.z, time]
    state.facing = [
      Math.cos(pose.yaw),
      -Math.sin(pose.yaw),
      wind,
      land.shadeAtEye(pose.x, pose.z, pose.height),
    ]
    return camera
  }
  function mount(device: Device, preload: (ctx: HostContext) => void) {
    return createRenderer({
      device,
      execution: { resolution: 'native', mode: 'auto', trace: 'counters' },
      modules: [habitat(state, preload), cells.module],
    })
  }
  const view = {
    id: 'range',
    world,
    document: grassland(count, cover, options.layers, options.compute),
  }
  return { land, count, cells, fly, state, cameraAt, mount, view }
}
