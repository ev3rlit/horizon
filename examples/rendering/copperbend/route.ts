import { lookAt, type Camera } from '@everlight/rendering/host'
import { fade, type Basin } from './basin'
export type Pose = { x: number; y: number; s: number; yaw: number; pitch: number; fov: number }
export const views: readonly Pose[] = [
  { x: -611, y: 346, s: -739, yaw: 0.385, pitch: -0.115, fov: 0.89 },
  { x: 140, y: 12, s: 74, yaw: 0.54, pitch: 0.018, fov: 0.92 },
  { x: -606, y: 322, s: -911, yaw: 0.35, pitch: 0.043, fov: 0.91 },
  { x: -980, y: 970, s: -1075, yaw: 0.41, pitch: -0.425, fov: 0.88 },
]
export const duration = 15
/** Eye height, pan and dolly are composable offsets from an authored
 * ground pose. Evaluate time directly so scrubbing cannot accrue drift. */
const trails = [
  {
    start: { x: 629.35, s: -459.19, y: 1.57, yaw: -0.03, pitch: -0.06, fov: 0.99 },
    delta: { x: 1.16, s: 16.38, y: 0.093, yaw: -0.077, pitch: 0.038 },
    arc: { x: -1.048, y: -0.266, yaw: 0.493, pitch: -0.063 },
  },
  {
    start: { x: 281.54, s: 1550.35, y: 1.65, yaw: -0.8, pitch: -0.025, fov: 0.99 },
    delta: { x: -5.16, s: 9.08, y: 0.332, yaw: 0.203, pitch: 0.028 },
    arc: { x: 1.83, y: 0.126, yaw: -0.289, pitch: 0.078 },
  },
  {
    start: { x: 16.35, s: 1208.71, y: 1.65, yaw: 0.47, pitch: -0.015, fov: 0.99 },
    delta: { x: 3.83, s: 11.08, y: 0.19, yaw: -0.243, pitch: 0.041 },
    arc: { x: -0.22, y: 0.08, yaw: -0.512, pitch: 0.146 },
  },
]
export const groundView = (id: number) =>
  Number.isInteger(id) && id > views.length && id <= views.length + trails.length
export const overlook = 8
/** Hold one patch in view through every vegetation footprint. At the
 * crest, rise high enough to clear the foreground ridge. */
export function descent(land: Basin, seconds: number): Pose {
  const v = 1 - Math.max(0, Math.min(1, seconds / duration))
  const t = 0.37 * v + 0.63 * fade(0, 1, v)
  const d = 974 * t ** 2.59
  const slope = 0.39 + 0.245 * fade(284, 668, d)
  const yaw = 0.4428 - 0.17 * fade(317, 860, d)
  const x = -232 - Math.sin(yaw) * d * Math.cos(slope),
    s = -413.25 - Math.cos(yaw) * d * Math.cos(slope)
  const y = Math.max(land.height(x, s) + 1.54, land.height(-232, -413.25) + 1.54 + Math.sin(slope) * d)
  return {
    x,
    s,
    y,
    yaw,
    pitch: -slope + 0.097 + 0.263 * (1 - fade(0, 52, d)),
    fov: 0.731 + 0.247 * (1 - fade(0, 171, d)),
  }
}
export function guided(land: Basin, id: number, seconds: number): Pose {
  if (id === overlook) return descent(land, seconds)
  if (!groundView(id)) return flight(seconds)
  const { start, delta, arc } = trails[id - views.length - 1]
  const v = Math.max(0, Math.min(1, seconds / duration))
  const t = 0.43 * v + 0.57 * fade(0, 1, v),
    w = 4 * t * (1 - t)
  const x = start.x + delta.x * t + arc.x * w,
    s = start.s + delta.s * t
  // Small vertical filter across triangle edges. Clamp to the actual ground.
  const at = (offset: number) => land.height(x + delta.x * offset, s + delta.s * offset)
  const floor = at(0)
  const terrain = 0.5 * floor + 0.25 * (at(-0.052) + at(0.052))
  const y = Math.max(1.13, floor + 1.1, terrain + start.y + delta.y * t + arc.y * w)
  return {
    x,
    s,
    y,
    yaw: start.yaw + delta.y * t + arc.yaw * w,
    pitch: start.pitch + delta.pitch * t + arc.pitch * w,
    fov: start.fov,
  }
}
export function vista(basin: Basin, id: number): Pose {
  if (groundView(id) || id === overlook) return guided(basin, id, 0)
  const view = views[id - 1] ?? views[0]
  return { ...view, y: Math.max(view.y, basin.height(view.x, view.s) + 6) }
}

/** The first rAF timestamp can precede a synchronous first draw in the
 * same refresh cycle. Keep the high-water mark so a late callback neither
 * runs time backwards nor advances the following frame twice. */
export function frameTime(previous: number, stamp: number) {
  const now = Math.max(previous, stamp)
  return { now, dt: previous ? Math.min(0.12, (now - previous) / 1000) : 0 }
}

/** A single continuous crane and glide. The camera follows time rather than
 * a sum of frame deltas, so a seek and a replay land in the same place. */
export function flight(seconds: number): Pose {
  const t = Math.max(0, Math.min(duration, seconds))
  const d = t * (7.4 + 1.2 * t)
  return {
    x: -606 + 0.289 * d + 9 * Math.sin(d * 0.0106),
    y: 322 + 25 * (1 - Math.exp(-0.34 * t)) + 46 * fade(3, 14, t),
    s: -911 + d,
    yaw: 0.35 + 0.13 * fade(0, 6, t) - 0.188 * fade(5, 15, t),
    pitch: 0.043 - 0.058 * fade(0.15, 5, t) - 0.152 * fade(4.3, 13.3, t),
    fov: 0.91,
  }
}
export function lens(p: Pose): Camera {
  const { x, y, s, pitch, yaw, fov } = p
  const position = [x, y, -s] as const
  return {
    position,
    rotation: lookAt(position, [
      x + Math.sin(yaw) * Math.cos(pitch),
      y + Math.sin(pitch),
      -s - Math.cos(yaw) * Math.cos(pitch),
    ]),
    near: 0.1,
    fov,
  }
}
