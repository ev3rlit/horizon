import type { Camera } from '../../../../packages/reference/src/scene'
import { Mesh } from './mesh'
import { quarters } from './quarters'
import { relays } from './relay'
import { deck, foundations, stairs } from './structures'

export const frame = { width: 1620, height: 929 } as const

// A single photograph constrains the angles, not the absolute scale.
export function stationCamera(): Camera {
  const yaw = (4.31645 * Math.PI) / 180
  const pitch = (5.75949 * Math.PI) / 180
  return {
    eye: [0, 2.16, 0],
    target: [Math.sin(yaw) * Math.cos(pitch), 2.16 + Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)],
    fovY: 77.37983,
  }
}

export function polarRelay(camera = stationCamera()) {
  const m = new Mesh()
  deck(m)
  stairs(m)
  quarters(m)
  relays(m)
  foundations(m)
  return m.finish(camera)
}
