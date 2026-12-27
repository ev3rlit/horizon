import type { Vec3 } from 'everlight-engine/spatial'
import { closingFoot, type Closing } from './stride'
import { clamp } from './terrain'
import { gait, heelStrike, type Walker } from './walk'

export type Alignment = Readonly<{
  start: number
  x: number
  z: number
  dx: number
  dz: number
  yaw: number
  angle: number
  lead: number
  steps: number
  seconds: number
}>

/** Split a turn into short alternating steps, with the trailing foot closing last. */
export function alignment(w: Walker, angle: number, dx = 0, dz = 0): Alignment {
  const distance = Math.hypot(dx, dz)
  // Limit the hip's travel per support change to 50 degrees or 12 cm.
  const steps = 1 + Math.max(1, Math.ceil(Math.hypot(angle / ((50 * Math.PI) / 180), distance / 0.12)))
  const seconds = 0.148 + (0.06 * Math.abs(angle) + 0.27 * distance) / (steps - 1)
  const lead = Math.sign(angle) || Math.sign(dx * Math.cos(w.yaw) + dz * Math.sin(w.yaw)) || 1
  return { start: w.time, x: w.x, z: w.z, dx, dz, yaw: w.yaw, angle, lead, steps, seconds }
}

const elapsed = (turn: Alignment, time: number) =>
  clamp((time - turn.start) / turn.seconds, 0, turn.steps)

/** Ramp angular speed over the first and last steps. */
export function turnPose(turn: Alignment, time: number) {
  const t = elapsed(turn, time)
  const end = turn.steps - t
  const progress = t < 1 ? 0.5 * t * t : end < 1 ? turn.steps - 1 - 0.5 * end * end : t - 0.5
  const u = progress / (turn.steps - 1)
  return { x: turn.x + u * turn.dx, z: turn.z + u * turn.dz, yaw: turn.yaw + turn.angle * u }
}

/** The stance foot holds its world contact while the other steps around the hip. */
function turnFoot(w: Walker, turn: Alignment, side: number) {
  const t = elapsed(turn, w.time)
  const first = side === turn.lead ? 0 : 1
  const step = first + 2 * Math.floor((t - first) / 2)
  const swing = clamp(t - step, 0, 1)
  const target = (index: number) => clamp((index + 1) / (turn.steps - 1), 0, 1)
  const from = target(step - 2)
  const u = from + (target(step) - from) * swing * swing * (3 - 2 * swing)
  const delta = w.yaw - (turn.yaw + turn.angle * u)
  const yaw = Math.atan2(Math.sin(delta), Math.cos(delta))
  const cs = Math.cos(yaw)
  const sn = Math.sin(yaw)
  const { lateral, reach } = heelStrike(side, gait(0))
  const dx = turn.x + turn.dx * u - w.x
  const dz = turn.z + turn.dz * u - w.z
  const sole: Vec3 = [
    cs * lateral - sn * reach + Math.cos(w.yaw) * dx + Math.sin(w.yaw) * dz,
    0,
    -sn * lateral - cs * reach + Math.cos(w.yaw) * dz - Math.sin(w.yaw) * dx,
  ]
  const weight = Math.min(1, Math.max(Math.abs(turn.angle) / 0.65, Math.hypot(turn.dx, turn.dz) / 0.11))
  const lift = weight * 0.056 * Math.sin(Math.PI * swing) ** 2
  const sway = -turn.lead * weight * 0.032 * Math.sin(Math.PI * t)
  return { sole, yaw, lift, sway }
}

type CancelledTurn = Closing & { pivotSway: number }
const cancelled = (c?: Closing): c is CancelledTurn => !!c && 'pivotSway' in c

/** Pass the sampled contacts to the walker's usual stop, airborne boot first. */
export function cancelTurn(w: Walker, turn: Alignment): CancelledTurn {
  const feet = [-1, 1].map((side) => turnFoot(w, turn, side))
  return {
    start: w.time,
    x: w.x,
    z: w.z,
    yaw: w.yaw,
    first: feet[0].lift > feet[1].lift ? -1 : 1,
    seconds: turn.seconds,
    feet: feet.map(({ sole, yaw, lift }) => ({ sole, yaw, roll: 0, gap: lift })),
    pivotSway: feet[0].sway,
  }
}

export function approachWeight(w: Walker) {
  if (w.alignment) return 1
  if (!cancelled(w.closing)) return 0
  const t = clamp((w.time - w.closing.start) / w.closing.seconds, 0, 1)
  return 1 - t * t * (3 - 2 * t)
}

export function approachFoot(w: Walker, side: number) {
  if (w.alignment) return turnFoot(w, w.alignment, side)
  if (!cancelled(w.closing)) return
  const { sole, yaw, gap } = closingFoot(w, side, w.closing)
  return { sole, yaw, lift: gap, sway: w.closing.pivotSway * approachWeight(w) }
}
