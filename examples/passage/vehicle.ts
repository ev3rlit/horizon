import { clamp, stoneAt, type Ground } from './terrain'
import {
  arrive,
  atRest,
  controls,
  follow,
  gait,
  tick,
  type Intent,
  type Point,
  type Walker,
} from './walk'
import { closing } from './stride'
import { alignment, cancelTurn, turnPose } from './approach'

type State = 'foot' | 'approach' | 'mount' | 'ride' | 'brake' | 'dismount'
export const drive = {
  reach: 4.8,
  climbSeconds: 1.55,
  cruise: 30.2,
  boost: 46,
  reverse: 6,
  acceleration: 11,
  braking: 18,
  coast: 2.8,
  maxBank: 0.47,
  clearance: 0.49,
}
const mix = (a: number, b: number, u: number) => a + (b - a) * u
const ease = (u: number) => u * u * (3 - 2 * u)
const wrap = (r: number) => Math.atan2(Math.sin(r), Math.cos(r))
const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt)
const toward = (n: number, goal: number, by: number) => n + clamp(goal - n, -by, by)
const floor = (ground: Ground, x: number, z: number) => Math.max(-controls.wadeDepth, ground(x, z))
const surface = (ground: Ground, x: number, z: number) => Math.max(0, ground(x, z))

/** A single physical vehicle persists between visits, even when the walker leaves it behind. */
export function parked(ground: Ground) {
  const x = 3.05,
    z = -1.45
  const bike = {
    x,
    z,
    y: 0,
    yaw: 0.3,
    bank: 0,
    pitch: 0,
    speed: 0,
    steer: 0,
    vertical: 0,
    mode: 'foot' as State,
    seat: 0,
    side: -1,
    power: 0,
    boost: false,
    wet: false,
    nearView: false,
    zoom: 0,
    lookUntil: 0,
    locating: false,
    changeAt: 0,
    message: '',
    until: 0,
  }
  bike.y = parkingHeight(bike, ground)
  return bike
}
export type Bike = ReturnType<typeof parked>
export type Journey = Walker & { bike: Bike }
export type DriveInput = Intent & { brake?: boolean }
export const startJourney = (ground: Ground): Journey => ({ ...arrive(), bike: parked(ground) })
export const separation = (s: Journey) => Math.hypot(s.x - s.bike.x, s.z - s.bike.z)
export const driving = (b: Bike) => b.mode === 'ride' || b.mode === 'brake'

function local(b: Bike, x: number, z: number) {
  const sn = Math.sin(b.yaw),
    cs = Math.cos(b.yaw)
  return { side: cs * (x - b.x) + sn * (z - b.z), back: cs * (z - b.z) - sn * (x - b.x) }
}
function point(b: Bike, side: number, back: number) {
  const sn = Math.sin(b.yaw),
    cs = Math.cos(b.yaw)
  return { x: b.x + cs * side - sn * back, z: b.z + sn * side + cs * back }
}
export function alongside(b: Bike, ground: Ground, side = b.side) {
  const { x, z } = point(b, side * 0.91, 0.08)
  return { x, y: floor(ground, x, z), z }
}
function underHull(b: { x: number; z: number; yaw: number }, ground: Ground) {
  const fx = Math.sin(b.yaw),
    fz = -Math.cos(b.yaw)
  return (d: number, side = 0) => surface(ground, b.x + fx * d - fz * side, b.z + fz * d + fx * side)
}
// Flight and parking must agree on the ground beneath the nose, tail and both skids.
function hullFloor(height: ReturnType<typeof underHull>, pitch: number, bank: number) {
  return Math.max(
    height(1.32) + 0.28 - 1.32 * Math.sin(pitch),
    height(-1.21) + 0.28 + 1.21 * Math.sin(pitch),
    height(-0.8, 0.45) + 0.25 + 0.45 * Math.sin(bank),
    height(-0.8, -0.45) + 0.25 - 0.45 * Math.sin(bank),
  )
}
function parkingHeight(b: { x: number; z: number; yaw: number }, ground: Ground): number {
  const height = underHull(b, ground)
  return Math.max(height(0) + drive.clearance, hullFloor(height, 0, 0))
}
function openSide(b: Bike, ground: Ground, side: number) {
  const { x, y, z } = alongside(b, ground, side)
  return (
    Math.hypot(x, z) < controls.maxRadius &&
    !stoneAt(x, y, z, 0.32) &&
    !stoneAt(x, y + 1.8, z, 0.32) &&
    Math.abs(parkingHeight(b, ground) - drive.clearance - y) < 0.74
  )
}
function chooseSide(b: Bike, ground: Ground, side: number) {
  if (openSide(b, ground, side)) return side
  return openSide(b, ground, -side) ? -side : 0
}
function insideHull(b: Bike, x: number, z: number) {
  const p = local(b, x, z)
  return Math.abs(p.side) < 0.72 && Math.abs(p.back + 0.12) < 1.72
}
function change(s: Journey, mode: State) {
  if (mode === 'foot' && s.closing?.destination) s.closing = { ...s.closing, destination: undefined }
  if (mode === 'foot' && s.alignment) s.closing = cancelTurn(s, s.alignment)
  s.alignment = undefined
  s.bike.mode = mode
  s.bike.locating = false
  s.bike.changeAt = s.time
  s.bike.until = 0
}
function hint(s: Journey, message: string) {
  s.bike.message = message
  s.bike.until = s.time + 2.8
}

/** One action requests a seat or a stop. A second press cancels approach or braking. */
export function interact(s: Journey, ground: Ground) {
  const b = s.bike
  if (b.mode === 'ride') {
    change(s, 'brake')
    return
  }
  if (b.mode === 'brake') {
    change(s, 'ride')
    return
  }
  if (b.mode === 'approach') {
    change(s, 'foot')
    return
  }
  if (b.mode !== 'foot') return
  if (separation(s) > drive.reach) {
    b.locating = true
    hint(s, '바이크 가까이 다가가세요')
    return
  }
  const preferred = local(b, s.x, s.z).side < 0 ? -1 : 1
  const side = chooseSide(b, ground, preferred)
  if (!side) {
    hint(s, '바이크 옆에 설 자리가 없습니다')
    return
  }
  b.side = side
  change(s, 'approach')
}

function align(s: Journey, ground: Ground, dt: number) {
  const b = s.bike
  const foot = alongside(b, ground)
  const p = local(b, s.x, s.z)
  // An approach from a nose or tail goes around the fairing before closing on the seat.
  const around = p.side * b.side < 0.75 && Math.abs(p.back + 0.12) > 1.63
  // Enter the last step from behind the foothold so the walk already turns
  // toward the bars. A rider walking down from the nose needs a full pivot.
  const lateral = Math.abs(p.side - b.side * 0.91)
  const offset = p.back >= 0.08 - lateral * 0.4 ? Math.min(lateral * 1.33, 0.28) : 0
  const goal = around
    ? point(b, b.side * 1.18, Math.sign(p.back) * Math.min(Math.abs(p.back), 2.02))
    : point(b, b.side * 0.91, 0.08 + offset)
  const gap = Math.hypot(goal.x - s.x, goal.z - s.z)
  const remaining = Math.hypot(foot.x - s.x, foot.z - s.z)
  const finish = !around && remaining < 0.035
  const direction = finish ? b.yaw : Math.atan2(goal.x - s.x, s.z - goal.z)
  const angle = wrap(direction - s.yaw)
  const smallTurn = 0.31
  if (!s.alignment && !s.speed && !s.gaitSpeed && !s.closing) {
    const facing = wrap(b.yaw - s.yaw)
    // If already within one step, close sideways or backwards without
    // first spinning to face the mark and then turning back to the bars.
    if (!around && remaining <= 0.4 && (remaining > 0.015 || Math.abs(facing) >= smallTurn)) {
      s.alignment = alignment(s, facing, foot.x - s.x, foot.z - s.z)
    } else if (!finish && Math.abs(angle) > 1.35) s.alignment = alignment(s, angle)
  }
  if (s.alignment) {
    const turn = s.alignment
    tick(s, atRest, dt, ground)
    const next = turnPose(turn, s.time)
    const y = floor(ground, next.x, next.z)
    if (stoneAt(next.x, y, next.z, 0.3) || stoneAt(next.x, y + 1.8, next.z, 0.3)) {
      change(s, 'foot')
      hint(s, '차체 옆으로 조금 더 다가가세요')
      return
    }
    s.turnRate = wrap(next.yaw - s.yaw) / dt
    s.yaw = wrap(next.yaw)
    s.x = next.x
    s.z = next.z
    s.y = y
    s.wet = s.y <= 0.01
    if (s.time >= turn.start + turn.steps * turn.seconds) {
      s.alignment = undefined
      s.turnRate = 0
    }
    return
  }
  if (!around && remaining < 0.17 && !s.closing && s.speed > 0.35) {
    const base = closing(s, gait(s.gaitSpeed ?? s.speed, s.grade))
    const yaw = Math.abs(wrap(b.yaw - s.yaw)) < smallTurn ? b.yaw : s.yaw
    s.closing = { ...base, seconds: 0.228, destination: { x: foot.x, z: foot.z, yaw } }
  }
  const effort = finish ? 0 : clamp(gap * 2.15, 0, 1) * clamp(1 - Math.abs(angle) * 0.68, 0, 1)
  const fromX = s.x,
    fromZ = s.z
  const rotation = finish
    ? Math.abs(angle) < smallTurn
      ? angle * damp(12, dt)
      : 0
    : clamp(angle, -dt * 7, dt * 7)
  s.yaw = wrap(s.yaw + rotation)
  const rel = s.yaw - s.heading
  tick(
    s,
    { ...atRest, forward: effort * Math.cos(rel), right: effort * Math.sin(rel) },
    dt,
    ground,
    (x, z) => insideHull(b, x, z),
  )
  s.turnRate += (rotation / dt) * damp(11, dt)
  if (finish) {
    // The walker decelerates on its normal clock. During the last few
    // centimetres, close on the foothold even while turning towards the bars.
    const settle = damp(10, dt)
    s.x = mix(fromX, foot.x, settle)
    s.z = mix(fromZ, foot.z, settle)
    s.y = floor(ground, s.x, s.z)
    s.wet = s.y <= 0.01
    if (
      remaining < 0.003 &&
      !s.speed &&
      !s.gaitSpeed &&
      !s.closing &&
      Math.abs(wrap(b.yaw - s.yaw)) < 0.02
    ) {
      Object.assign(s, foot, { yaw: b.yaw, pivot: foot.y, phase: 0, turnRate: 0, wet: foot.y <= 0.01 })
      change(s, 'mount')
      return
    }
  }
  if (s.time - b.changeAt > 5) {
    change(s, 'foot')
    hint(s, '차체 옆으로 조금 더 다가가세요')
  }
}

// Fit the hover plane to both skids, then sample the flight corridor ahead.
// The spring smooths small stones, the hard lower bound protects the hull at a crest.
function levitate(b: Bike, ground: Ground, dt: number) {
  const height = underHull(b, ground)
  const speed = Math.abs(b.speed)
  const pitch = clamp(Math.atan((height(2.6) - height(-2.6)) / 5.2), -0.44, 0.52)
  b.pitch = mix(b.pitch, pitch * clamp(speed / 4, 0, 1), damp(6, dt))
  const minimum = Math.max(height(0) + 0.31, hullFloor(height, b.pitch, b.bank))
  let target = height(0) + drive.clearance + 0.28 * b.power
  for (let i = 1; i <= 6; i++) {
    const d = i * 0.052 * b.speed
    target = Math.max(
      target,
      height(d) + drive.clearance + 0.17 * clamp(speed / 5, 0, 1) - 0.048 * i * i,
    )
  }
  target = Math.max(minimum, target)
  const rate = target > b.y ? 13 : 7
  b.vertical += ((target - b.y) * rate * rate - 2 * rate * b.vertical) * dt
  b.y += b.vertical * dt
  if (b.y < minimum) {
    b.y = minimum
    b.vertical = Math.max(0, b.vertical)
  }
  b.wet = ground(b.x, b.z) < 0.04
}

function pilot(s: Journey, input: DriveInput, ground: Ground, dt: number) {
  const b = s.bike
  const stop = b.mode === 'brake' || input.brake
  const throttle = stop ? 0 : clamp(input.forward, -1, 1)
  const boost = input.run && throttle > 0
  const aim = throttle * (throttle < 0 ? drive.reverse : boost ? drive.boost : drive.cruise)
  const rate =
    stop || throttle * b.speed < 0
      ? drive.braking
      : throttle === 0
        ? drive.coast + 0.095 * Math.abs(b.speed)
        : Math.abs(aim) < Math.abs(b.speed)
          ? 6
          : throttle < 0
            ? 5
            : drive.acceleration + (boost ? 3 : 0)
  const radius = Math.hypot(b.x, b.z)
  const outward = (b.x * Math.sin(b.yaw) - b.z * Math.cos(b.yaw)) / Math.max(1, radius)
  const remaining = controls.maxRadius - 3 - radius
  let speed = toward(b.speed, aim, rate * dt)
  if (outward * speed > 0 && remaining < 90) {
    const safe = Math.sqrt(Math.max(0, 2 * drive.braking * remaining))
    speed = Math.sign(speed) * Math.min(Math.abs(speed), safe)
    if (remaining < 8) hint(s, '경계에 도착했습니다. 방향을 돌려주세요')
  }
  const steer = b.mode === 'brake' ? 0 : clamp(input.right, -1, 1)
  b.steer = mix(b.steer, steer, damp(8, dt))
  const ratio = Math.abs(speed) / drive.boost
  const turn = b.steer * (1.78 - 0.94 * ratio) * (speed < -0.2 ? -1 : 1)
  const yaw = wrap(b.yaw + turn * dt)
  const x = b.x + Math.sin(yaw) * speed * dt,
    z = b.z - Math.cos(yaw) * speed * dt
  // Keep enough space to turn in place and put either foot down near the arch.
  const h = surface(ground, x, z)
  if (
    stoneAt(x, h, z, 1.8) ||
    stoneAt(x, h + 2.1, z, 1.8) ||
    Math.hypot(x, z) > controls.maxRadius - 2
  ) {
    speed = 0
  } else {
    b.x = x
    b.z = z
  }
  b.yaw = yaw
  b.speed = speed
  b.bank = mix(b.bank, drive.maxBank * b.steer * clamp(Math.abs(speed) / 19, 0, 1), damp(6, dt))
  b.boost = boost && speed > drive.cruise
  b.power = mix(
    b.power,
    clamp(0.1 + Math.abs(speed) * 0.017 + 0.1 * Math.max(throttle, 0), 0, 1),
    damp(5, dt),
  )
  levitate(b, ground, dt)
  if (b.mode === 'brake' && speed === 0) {
    // Do not keep hovering at flight height when braking on a convex shelf.
    const dock = parkingHeight(b, ground)
    b.y = mix(b.y, dock, damp(11, dt))
    const side = chooseSide(b, ground, b.side)
    if (!side) {
      change(s, 'ride')
      hint(s, '평평한 곳으로 이동해 내려주세요')
    } else if (Math.abs(b.y - dock) < 0.12 && Math.abs(b.bank) + Math.abs(b.pitch) < 0.05) {
      b.side = side
      Object.assign(s, alongside(b, ground), { yaw: b.yaw, phase: 0, speed: 0 })
      s.pivot = s.y
      s.wet = s.y <= 0.01
      b.boost = false
      change(s, 'dismount')
      return
    }
  }
  Object.assign(s, { x: b.x, y: b.y - drive.clearance, z: b.z, yaw: b.yaw, wet: b.wet, speed: 0 })
  s.pivot = s.y
}

function transfer(s: Journey, ground: Ground, dt: number) {
  const b = s.bike
  const mounting = b.mode === 'mount'
  b.seat = toward(b.seat, mounting ? 1 : 0, dt / drive.climbSeconds)
  b.power = 0.1 * ease(b.seat)
  b.y = mix(b.y, parkingHeight(b, ground), damp(7, dt))
  b.pitch *= Math.exp(-10 * dt)
  b.bank *= Math.exp(-10 * dt)
  b.steer = b.vertical = 0
  if (mounting && b.seat === 1) {
    change(s, 'ride')
    Object.assign(s, { x: b.x, y: b.y - drive.clearance, z: b.z, yaw: b.yaw })
  } else if (!mounting && b.seat === 0) {
    change(s, 'foot')
    s.lift = 0
    s.pivot = s.y
    b.nearView = false
  }
}

/** Reuse the walker's clock for all modes. Pausing freezes approach, flight and the saddle animation. */
export function travel(s: Journey, input: DriveInput, elapsed: number, ground: Ground) {
  const dt = clamp(elapsed, 0, 0.1),
    count = Math.ceil(dt * 120)
  const b = s.bike
  for (let i = 0; i < count; i++) {
    const step = dt / count
    if (b.mode === 'foot') {
      if (b.locating) {
        const angle = wrap(Math.atan2(b.x - s.x, s.z - b.z) - s.heading)
        if (input.turn || separation(s) <= drive.reach || Math.abs(angle) < 0.003) b.locating = false
        else s.heading = wrap(s.heading + clamp(angle * damp(9, step), -4 * step, 4 * step))
      }
      tick(s, input, step, ground, (x, z) => insideHull(b, x, z))
    } else if (b.mode === 'approach') align(s, ground, step)
    else {
      s.time += step
      if (driving(b)) pilot(s, input, ground, step)
      else transfer(s, ground, step)
    }
    if (b.mode === 'foot' || b.mode === 'approach') {
      b.y = parkingHeight(b, ground) + 0.022 * Math.sin(s.time * 2.7)
    }
    if (b.mode !== 'foot' && s.time > b.lookUntil) {
      // Frame the leg swing side-on, then leave a clear path ahead for the first step.
      const position =
        b.mode === 'approach'
          ? 0.55
          : b.mode === 'dismount'
            ? Math.sin(b.seat * Math.PI) - 0.4 * (1 - b.seat)
            : 1 - ease(b.seat)
      const desired = b.yaw - b.side * position * 0.68
      s.heading = wrap(s.heading + wrap(desired - s.heading) * damp(4.4, step))
    }
    b.zoom = mix(b.zoom, b.nearView ? 1 : 0, damp(5, step))
  }
}

// The same shoulder view moves behind the saddle. The closer side mount lets
// the rider feel the bank, while the chase camera preserves a level horizon.
export function chase(s: Journey, ground: Ground) {
  const b = s.bike
  const seated = ease(b.seat)
  const zoom = b.zoom
  const strength = clamp(Math.abs(b.speed) / drive.boost, 0, 1)
  const yaw = s.heading,
    sn = Math.sin(yaw),
    cs = Math.cos(yaw)

  const pivot = b.y + 0.63
  const distance = Math.max(3.2, mix(s.distance * 0.85 + strength * 1.12, 3.66, zoom))
  const shoulder = mix(0.36, -1.32, zoom)
  const look = mix(1.4 + strength * 2.6, 3.8, zoom)

  // Move the target with a deliberate look-around so a drag can orbit 360°.
  const aim: Point = [b.x + sn * look, pivot + 0.08 + b.pitch * look * 0.65, b.z - cs * look]
  let slope = Math.tan(clamp(s.tilt + 0.107 - 0.11 * zoom, -0.055, 0.9)) - 0.5 * b.pitch
  let length = distance
  for (let i = 1; i <= 24; i++) {
    const d = (distance * i) / 24
    const px = b.x - sn * d + (cs * shoulder * i) / 24
    const pz = b.z + cs * d + (sn * shoulder * i) / 24
    const h = surface(ground, px, pz)
    slope = Math.max(slope, (h + 0.35 - pivot) / d)
    if (stoneAt(px, pivot + d * slope, pz, 0.2)) {
      length = Math.max(0.5, d - 0.35)
      break
    }
  }
  // Close to a wall swing overhead so the camera stays outside the pilot.
  const rise = Math.max(slope * length, Math.max(0, 2.6 - length) * 1.2)
  const offset = (shoulder * length) / distance
  const position: Point = [
    b.x - sn * length + cs * offset,
    pivot + rise,
    b.z + cs * length + sn * offset,
  ]
  const bank = b.bank * (0.22 + 0.52 * zoom)
  const up: Point = [cs * Math.sin(bank), Math.cos(bank), sn * Math.sin(bank)]
  const fov = ((47 + strength * 13 + zoom * 4) * Math.PI) / 180
  if (seated === 1) return { position, target: aim, up, fov }
  const foot = follow(s, ground)
  const blend = (a: Point, c: Point): Point => [
    mix(a[0], c[0], seated),
    mix(a[1], c[1], seated),
    mix(a[2], c[2], seated),
  ]
  return {
    position: blend(foot.position, position),
    target: blend(foot.target, aim),
    up,
    fov: mix(foot.fov, fov, seated),
  }
}
