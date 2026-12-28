import { lookAt, type Camera, type RenderWorld } from '@everlight/rendering/host'
import type { Device } from '@everlight/rendering/device'
import { routeAt, type Route } from './input'
import { valleyInputs } from './directory'
import { openValley, world } from './frame'

export function routeCamera(route: Route, i: number, offset = 0): Camera {
  const { x, y, z, pitch, yaw, fov } = routeAt(route, i, offset)
  const rad = Math.PI / 180
  const heading = yaw * rad
  return {
    position: [x, y, z],
    rotation: lookAt([0, 0, 0], [Math.sin(heading), Math.tan(pitch * rad), -Math.cos(heading)]),
    fov: fov * rad,
    near: 0.1,
  }
}
function climate(route: Route, i: number): RenderWorld {
  const state = routeAt(route, i)
  const angle = (state.sun * Math.PI) / 180
  return {
    ...world,
    revision: i + 1,
    instances: [],
    lights: [
      {
        id: 'sun',
        kind: 'directional',
        direction: [0, -Math.sin(angle), -Math.cos(angle)],
        color: [1, 0.93, 0.85],
        illuminance: 44000 * (1 - state.cloud * 0.72),
      },
    ],
  }
}
/** A publication edit is a cut. Both eyes bind the same snapshot. */
export function replay(
  device: Device,
  size: readonly [number, number],
  route: Route,
  terrain: 'full' | 'compact' = 'full',
) {
  let scene: Awaited<ReturnType<typeof openValley>> | undefined,
    revision = 0
  return {
    async step(i: number) {
      const state = routeAt(route, i)
      const next = route === 'C' ? (i < 120 ? 1 : i < 480 ? 2 : 3) : 1
      const primary = routeCamera(route, i)
      if (!scene || next !== revision) {
        if (scene) {
          await device.idle()
          scene.dispose()
        }
        scene = await openValley(
          device,
          size,
          valleyInputs('standard', { revision: next, removed: state.removed, terrain }),
          primary,
        )
        revision = next
      }
      await scene.frame(
        state.t,
        primary,
        state.auxiliary ? routeCamera('A', 0) : undefined,
        climate(route, i),
      )
      return scene
    },
    dispose() {
      scene?.dispose()
      scene = undefined
    },
  }
}
