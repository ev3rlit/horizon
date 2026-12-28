import { lookAt, type Camera } from '@everlight/rendering/host'
import type { Land } from './land'
import { meadow } from './planting'
export const views = [
  ['초원', 0, 0, meadow.eye, 0, meadow.pitch],
  ['풀잎', -3.2, 4, 0.65, 0.13, 0.037],
  ['숲길', 107, 60, 1.72, -1.77, 0.009],
  ['구릉', -162, -208, 2.15, 0.49, -0.2],
  ['상공', 40, -274, 172, -0.25, -0.53],
  ['고속 횡단', -78, -85, 4, 0.18, -0.086],
  ['야생초', -9, 119, 1.04, 0.41, -0.237],
  ['숲 가장자리', 15, 8, 1.59, 0.67, 0.035],
  ['나뭇잎', 107, 60, 1.72, -1.77 + 542 * 0.0026, 0.009 + 299 * 0.0026],
] as const
export function vantage(id: number) {
  const [, x, z, height, yaw, pitch] = views[id - 1] ?? views[0]
  return { x: Number(x), z: Number(z), height: Number(height), yaw: Number(yaw), pitch: Number(pitch) }
}
export type Pose = ReturnType<typeof vantage>
export function lens(pose: Pose, land: Land): Camera {
  const { x, z, yaw, pitch, height } = pose
  const y = land.height(x, z) + height
  const position = [x, y, -z] as const
  return {
    position,
    rotation: lookAt(position, [
      x + Math.sin(yaw) * Math.cos(pitch),
      y + Math.sin(pitch),
      -z - Math.cos(yaw) * Math.cos(pitch),
    ]),
    near: 0.028,
    fov: meadow.fov,
  }
}
