import { closing, closingFoot, heelStrike, type Closing, type Restart } from './stride'
import { clamp, stoneAt, type Ground } from './terrain'
export { heelStrike } from './stride'

export type Point = readonly [number, number, number]
export const trailSize = 16
export const startTime = 120
export const controls = {
  walk: 2,
  run: 5,
  maxRadius: 2800,
  wadeDepth: 0.15,
  distance: 6.6,
  shoulder: 0.86,
  tilt: 0.068,
  heading: 0.115,
  fov: (46 * Math.PI) / 180,
}
export type Intent = Readonly<{ forward: number; right: number; run: boolean; turn: number }>
export type Walker = ReturnType<typeof arrive>
export const atRest: Intent = { forward: 0, right: 0, run: false, turn: 0 }
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

/** Starting pose shared by the last frame of the dolly and the first live frame. */
export function arrive() {
  return {
    x: 0,
    y: 8,
    z: 0,
    yaw: 0,
    phase: 0,
    speed: 0,
    // Locomotion is sampled at the same substeps as travel so quick input
    // changes are absorbed by the pose, even when several ticks share a draw.
    gaitSpeed: undefined as number | undefined,
    turnRate: 0,
    closing: undefined as Closing | undefined,
    restart: undefined as Restart | undefined,
    alignment: undefined as import('./approach').Alignment | undefined,
    grade: undefined as number | undefined,
    time: startTime,
    wet: false,
    heading: controls.heading,
    tilt: controls.tilt,
    distance: controls.distance,
    pivot: 8,
    lift: 0,
    boom: controls.distance,
    step: 0,
    firstContact: 0,
    trail: Array<number>(trailSize * 4).fill(0),
  }
}
export function orbit(s: Walker, horizontal: number, vertical: number, zoom = 0) {
  s.heading = wrap(s.heading + horizontal)
  s.tilt = clamp(s.tilt + vertical, -0.14, 1.06)
  s.distance = clamp(s.distance + zoom, 3.2, 11)
}

function blocked(x: number, y: number, z: number) {
  return Math.hypot(x, z) > controls.maxRadius || stoneAt(x, y, z, 0.3) || stoneAt(x, y + 1.8, z, 0.3)
}

/** Derive stride, stance duration and reach from pace in metres per second and rise per metre. */
export function gait(speed: number, grade = 0) {
  const k = clamp((speed - controls.walk) / (controls.run - controls.walk), 0, 1)
  const run = k * k * (3 - 2 * k)
  const blend = clamp(speed / controls.walk, 0, 1)
  const start = clamp(speed / 1.02, 0, 1)
  const walkStride = 0.39 + 1.18 * Math.pow(blend, 0.76)
  const stride = walkStride + 1.56 * run
  // Blend the distance covered during support. Interpolating both stride
  // and the support fraction made the trailing leg too long at a jog.
  const contactDistance = walkStride * (0.606 - 0.066 * blend) * (1 - run) + 3.13 * 0.275 * run
  return {
    run,
    plant: start * start * (3 - 2 * start),
    walk: blend * blend * (3 - 2 * blend),
    stride: stride * (1 - 0.25 * clamp(Math.abs(grade) / 0.55, 0, 1)),
    // Place the heel closer to the body downhill. The rear foot can then
    // finish pushing off without pulling the whole torso down at each step.
    bias: -0.04 * blend + clamp(grade * 0.36, -0.111, 0.06),
    support: contactDistance / stride,
  }
}

// Small substeps prevent tunnelling and make it possible to slide along a rib.
type Obstacle = (x: number, z: number) => boolean
function advance(s: Walker, input: Intent, dt: number, ground: Ground, occupied?: Obstacle) {
  const pace = s.gaitSpeed ?? 0
  const stop = s.closing
  if (stop && (input.forward || input.right) && !stop.destination) {
    s.firstContact = s.step
    s.restart = { start: s.time, feet: [closingFoot(s, -1, stop), closingFoot(s, 1, stop)] }
    s.closing = undefined
  } else if (!stop && !s.alignment && !input.forward && !input.right && pace > 0.6) {
    s.closing = closing(s, gait(pace, s.grade))
    s.restart = undefined
  }
  if (s.restart && s.time - s.restart.start >= 0.155) s.restart = undefined
  s.time += dt
  if (s.closing && s.time - s.closing.start >= 2 * s.closing.seconds) s.closing = undefined
  const beforeYaw = s.yaw
  if (input.turn) orbit(s, input.turn * dt * 1.65, 0)
  const strength = Math.min(1, Math.hypot(input.right, input.forward))
  const headingError =
    strength > 0 ? wrap(s.heading + Math.atan2(input.right, input.forward) - s.yaw) : 0
  s.yaw = wrap(s.yaw + clamp(headingError, -dt * 9, dt * 9))
  const corner = 1 - 0.73 * clamp((Math.abs(headingError) - 0.42) / 1.28, 0, 1)
  const target = corner * strength * (input.run ? controls.run : controls.walk) * (s.wet ? 0.76 : 1)
  const speed = s.speed + (target - s.speed) * (1 - Math.exp(-dt * (target > 0 ? 10 : 16)))
  const length = (speed < 0.012 ? 0 : speed) * dt
  const dx = Math.sin(s.yaw) * length,
    dz = -Math.cos(s.yaw) * length
  const fromX = s.x,
    fromZ = s.z,
    fromY = s.y
  function attempt(x: number, z: number) {
    const height = ground(x, z)
    const y = Math.max(-controls.wadeDepth, height)
    if (blocked(x, y, z) || occupied?.(x, z)) return false
    s.x = x
    s.z = z
    s.y = y
    s.wet = height <= 0.01
    return true
  }
  if (length && !attempt(s.x + dx, s.z + dz) && !attempt(s.x + dx, s.z)) attempt(s.x, s.z + dz)
  const moved = Math.hypot(s.x - fromX, s.z - fromZ)
  s.speed = moved / dt
  s.gaitSpeed = pace + clamp(s.speed - pace, -(9 + pace * 3) * dt, 15 * dt)
  s.turnRate += (wrap(s.yaw - beforeYaw) / dt - s.turnRate) * (1 - Math.exp(-dt * 11))
  if (moved > 0) {
    const grade = clamp((s.y - fromY) / moved, -0.6, 0.6)
    const previous = pace === 0 ? grade : (s.grade ?? grade)
    s.grade = previous + (grade - previous) * (1 - Math.exp(-moved * 5))
  }
  const motion = gait(s.gaitSpeed, s.grade)
  const { stride } = motion
  // Leave the planted foot under the hip when starting. At rest both feet
  // are close to the body, not at the full extension of a heel strike.
  if (pace === 0 && moved > 0) {
    s.firstContact = s.step
    s.phase = (Math.floor(s.phase / Math.PI) + 0.5) * Math.PI
  }
  const before = s.phase
  if (!s.closing) s.phase += (moved * 2 * Math.PI) / stride
  if (Math.floor(before / Math.PI) !== Math.floor(s.phase / Math.PI)) {
    const side = Math.cos(s.phase) > 0 ? 1 : -1
    const i = (s.step++ % trailSize) * 4
    const strike = heelStrike(side, motion)
    // The contact happened inside this substep. Back out the fraction
    // travelled since then, otherwise an already planted foot jumps ahead.
    const overshoot = ((s.phase % Math.PI) * stride) / (2 * Math.PI)
    const reach = strike.reach - overshoot
    s.trail[i] = s.x + strike.lateral * Math.cos(s.yaw) + reach * Math.sin(s.yaw)
    s.trail[i + 1] = s.z + strike.lateral * Math.sin(s.yaw) - reach * Math.cos(s.yaw)
    s.trail[i + 2] = s.yaw
    s.trail[i + 3] = s.time
  }
  s.pivot += (s.y - s.pivot) * (1 - Math.exp(-dt * 9))
  s.lift *= Math.exp(-dt * 6)
  s.boom += (s.distance - s.boom) * (1 - Math.exp(-dt * 7))
}

/** Integrate only active time. A long stall cannot carry the walker across a river. */
export function tick(s: Walker, input: Intent, elapsed: number, ground: Ground, occupied?: Obstacle) {
  const dt = clamp(elapsed, 0, 0.1)
  const count = Math.ceil(dt * 120)
  for (let i = 0; i < count; i++) advance(s, input, dt / count, ground, occupied)
}

// Start at shoulder height. Lift over terrain and pull in at a solid obstacle.
// Returning to the desired distance is damped, even when rotating near a wall.
export function follow(s: Walker, ground: Ground) {
  const sn = Math.sin(s.heading),
    cs = Math.cos(s.heading)
  const pivot = Math.max(s.pivot + 1.18, s.y + 0.92)
  const reach = Math.min(controls.shoulder, s.boom * 0.15)
  const target: Point = [s.x + cs * reach, pivot, s.z + sn * reach]
  let rise = Math.tan(s.tilt)
  const length = s.boom
  const steps = Math.ceil(length / 0.2)
  for (let i = 1; i <= steps; i++) {
    const d = (length * i) / steps
    const side = (reach * i) / steps
    const x = s.x + cs * side - sn * d,
      z = s.z + sn * side + cs * d
    // Keep a ray to the lower leg clear, including on the reverse slope.
    const base = s.y + 0.34
    const minimum = (Math.max(0, ground(x, z)) + 0.15 - base) / d - (pivot - base) / length
    rise = Math.max(rise, minimum)
    if (stoneAt(x, pivot + d * rise, z, 0.16)) {
      s.boom = Math.max(0.12, d - 0.26)
      break
    }
  }
  s.lift = Math.max(s.lift, rise - Math.tan(s.tilt))
  rise = Math.tan(s.tilt) + s.lift
  const side = reach * Math.min(1, s.boom / 2)
  const position: Point = [
    s.x + cs * side - sn * s.boom,
    pivot + s.boom * rise,
    s.z + sn * side + cs * s.boom,
  ]
  return { position, target, fov: controls.fov }
}
