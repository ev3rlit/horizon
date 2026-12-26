import { fault } from '../../ir/fault'
import type { Vec3 } from '../../scene/types'

/** Positions in metres for one completed cloud map, with the world height above the curved ground. */
export type CloudShadowSample = Readonly<{
  place: Vec3
  capturedXZ: readonly [number, number]
  towardSun: Vec3
  bottomM: number
  topM: number
  rangeM: number
}>

/** Reports where a shadow lookup meets the cloud base and whether it uses a repeated tile.
 * Inspect each completed map at its own capture position. Points above the layer do not sample it. */
export function inspectCloudShadow(sample: CloudShadowSample) {
  const { place, capturedXZ, towardSun, bottomM, topM, rangeM } = sample
  if (
    place.length !== 3 ||
    capturedXZ.length !== 2 ||
    towardSun.length !== 3 ||
    ![...place, ...capturedXZ, ...towardSun, bottomM, topM, rangeM].every(Number.isFinite) ||
    rangeM <= 0 ||
    bottomM >= topM ||
    Math.abs(Math.hypot(...towardSun) - 1) > 1e-5
  )
    throw fault(
      'cloudShadow',
      ['cloud.shadow'],
      'Expected finite places, a unit sun direction and a nonempty map and layer.',
    )
  if (place[1] >= topM) return null
  const distance = (bottomM - place[1]) / Math.max(0.05, towardSun[1])
  const x = place[0] + towardSun[0] * distance,
    z = place[2] + towardSun[2] * distance
  // The camera owns a half-open square of one period per axis.
  const tileX = Math.floor((x - capturedXZ[0]) / rangeM + 0.5),
    tileZ = Math.floor((z - capturedXZ[1]) / rangeM + 0.5)
  return {
    projectedXZ: [x, z] as const,
    sampledXZ: [x - tileX * rangeM, z - tileZ * rangeM] as const,
    repeated: tileX !== 0 || tileZ !== 0,
  }
}
