/** Cameras as plain values: a state, and functions that turn input into the next state. */
import {
  axisRotation,
  multiplyQuaternions,
  rotate,
  type ViewCamera,
  type Vec3,
} from '@everlight/rendering/host'

export type Mode = 'orbit' | 'walk'
/** A look around a target. Walking keeps the distance, so that both modes share one state. */
export type Rig = Readonly<{
  mode: Mode
  target: Vec3
  distance: number
  /** Angles of the line of sight, rad. */
  yaw: number
  pitch: number
}>
/** What the visitor does in a frame. Angles in rad, `move` along right, up and ahead from -1 to 1. */
export type Input = Readonly<{
  turn: readonly [number, number]
  zoom: number
  move: Vec3
  fast: boolean
}>
/** Height of the ground at a place, for scenes that know it, m. */
export type Ground = (x: number, z: number) => number

const eyeHeight = 1.7
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
const along = (from: Vec3, way: Vec3, length: number): Vec3 => [
  from[0] + way[0] * length,
  from[1] + way[1] * length,
  from[2] + way[2] * length,
]
const rotationOf = ({ yaw, pitch }: Rig) =>
  multiplyQuaternions(axisRotation([0, 1, 0], yaw), axisRotation([1, 0, 0], pitch))
const eyeOf = (rig: Rig): Vec3 => along(rig.target, rotate(rotationOf(rig), [0, 0, 1]), rig.distance)

/** Takes over the place and the line of sight of a camera. */
export function rigOf(camera: ViewCamera, distance: number, mode: Mode): Rig {
  const [x, y, z] = rotate(camera.rotation, [0, 0, -1])
  return {
    ...{ mode, distance, yaw: Math.atan2(-x, -z), pitch: Math.asin(clamp(y, -1, 1)) },
    target: along(camera.position, [x, y, z], distance),
  }
}
export const cameraOf = (rig: Rig, lens: ViewCamera): ViewCamera => ({
  ...lens,
  position: eyeOf(rig),
  rotation: rotationOf(rig),
})

/** Moves a rig by the input of `delta` seconds. */
export function step(rig: Rig, input: Input, delta: number, ground?: Ground): Rig {
  const yaw = (rig.yaw + input.turn[0]) % (2 * Math.PI)
  const pitch = clamp(rig.pitch + input.turn[1], -1.54, 1.54)
  const flat = axisRotation([0, 1, 0], yaw)
  const size = Math.max(1, Math.hypot(...input.move))
  const move = (speed: number): Vec3 =>
    rotate(
      flat,
      [input.move[0], input.move[1], -input.move[2]].map(
        (v) => (v / size) * speed * delta,
      ) as unknown as Vec3,
    )
  if (rig.mode === 'orbit') {
    const distance = clamp(rig.distance * Math.exp(input.zoom), 0.15, 5000)
    // It crosses what it looks at in the same time from any distance.
    const next = { ...rig, yaw, pitch, distance }
    return { ...next, target: along(rig.target, move(distance * (input.fast ? 2 : 0.6)), 1) }
  }
  // Turning while walking keeps the eye in place, and not the target.
  const eye = along(eyeOf(rig), move(input.fast ? 7 : 1.8), 1)
  const height = ground ? ground(eye[0], eye[2]) + eyeHeight : eye[1]
  const smooth = ground ? eye[1] + (height - eye[1]) * (1 - Math.exp(-delta * 8)) : eye[1]
  const turned = { ...rig, yaw, pitch }
  const away = rotate(rotationOf(turned), [0, 0, -1])
  return { ...turned, target: along([eye[0], smooth, eye[2]], away, rig.distance) }
}
