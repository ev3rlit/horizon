import { clamp } from './terrain'
import type { Walker, gait } from './walk'
import type { Vec3 } from 'everlight-engine/spatial'

type Motion = ReturnType<typeof gait>
const ease = (x: number) => {
  const t = clamp(x, 0, 1)
  return t * t * (3 - 2 * t)
}
const blend = (a: number, b: number, t: number) => a + (b - a) * t

// A stride starts at heel strike. The arc starts later, at toe-off.
// Each key holds swing fraction, rearward distance in units of half stance,
// its tangent, and the clearance underneath the low end of the sole.
type Key = readonly [number, number, number, number]
const walkKeys: Key[] = [
  [0, 1, 0, 0],
  [0.16, 1.1, -0.55, 0.039],
  [0.34, 0.76, -2.95, 0.066],
  [0.56, -0.04, -3.87, 0.043],
  [0.81, -0.94, -2.21, 0.029],
  [0.93, -1.066, 0.1, 0.017],
  [1, -1, 0, 0],
]
const runKeys: Key[] = [
  [0, 1, 0, 0],
  [0.135, 1.4, 0, 0.112],
  [0.315, 1.1, -2.05, 0.267],
  [0.46, 0.714, -2.92, 0.301],
  [0.64, 0.086, -4.18, 0.209],
  [0.81, -0.732, -4.9, 0.103],
  [0.929, -1.147, -0.3, 0.048],
  [1, -1, 0, 0],
]
function arc(keys: Key[], u: number, rate: number) {
  let i = 1
  while (i < keys.length - 1 && u > keys[i][0]) i++
  const [x, a, va, lo] = keys[i - 1],
    [y, b, vb, hi] = keys[i]
  const t = (u - x) / (y - x)
  const impulse = (y - x) * t * (1 - t) * ((1 - t) * (x === 0 ? rate : va) - t * (y === 1 ? rate : vb))
  return { back: blend(a, b, ease(t)) + impulse, gap: blend(lo, hi, ease(t)) }
}
export function heelStrike(side: number, { plant, stride, support, bias }: Motion) {
  return {
    lateral: side * (0.145 - 0.065 * plant),
    reach: 0.059 - side * 0.075 * (1 - plant) + plant * (0.5 * support * stride + bias),
  }
}

export type Contact = { sole: Vec3; yaw: number; roll: number; gap: number }
export function strideFoot(w: Walker, s: number, m: Motion): Contact {
  const { plant, walk, run, stride, support } = m
  const strike = heelStrike(s, m)
  const cycle = (w.phase / (2 * Math.PI) + (s < 0 ? 0.5 : 0)) % 1
  const u = clamp((cycle - support) / (1 - support), 0, 1)
  const rate = (2 * (1 - support)) / support
  const walking = arc(walkKeys, u, rate),
    running = arc(runKeys, u, rate)
  const back = blend(walking.back, running.back, run)
  const z = plant * stride * (u === 0 ? cycle : support * 0.5 * (1 + back)) - strike.reach
  const x = strike.lateral + s * (0.019 + 0.016 * run) * walk * Math.sin(Math.PI * u) ** 2
  // Heel first, then flat support, push off the forefoot, fold the leg
  // behind the hip, then dorsiflex shortly before the next touchdown.
  const toe =
    ease((cycle - support + 0.113 - 0.041 * run) / (0.178 + 0.034 * run)) *
    (1 - ease((u - 0.19 - 0.155 * run) / 0.385))
  const heel = ease((u - 0.648) / 0.28) * (1 - ease((u - 0.928) / 0.072))
  const gap = blend(walking.gap, running.gap, run) * (0.44 * plant + 0.56 * walk)
  const size = w.trail.length / 4
  const mark = w.step - (cycle < 0.5 ? 1 : 2)
  const i = ((mark + size) % size) * 4
  const yawDelta = w.trail[i + 2] - w.yaw
  const dx = w.trail[i] - w.x,
    dz = w.trail[i + 1] - w.z
  const cs = Math.cos(w.yaw),
    sn = Math.sin(w.yaw)
  const mx = cs * dx + sn * dz,
    mz = cs * dz - sn * dx
  const miss = Math.hypot(mx - x, mz - z)
  const lock =
    mark < w.firstContact
      ? 0
      : plant *
        (1 - ease(u / 0.26)) *
        (1 - ease((miss - 0.116) / 0.215)) *
        (1 - ease((1 - Math.cos(yawDelta) - 0.09) / 0.53)) *
        (1 - ease((w.time - w.trail[i + 3] - 0.52) / 0.22))
  const contactZ = blend(z, mz, lock)
  const push = Math.max(toe, ease((contactZ - 0.206) / 0.31))
  const roll = walk * ((0.21 - 0.058 * run) * heel - (0.768 + 0.284 * run) * push)
  return {
    sole: [blend(x, mx, lock), 0, contactZ],
    yaw: -Math.atan2(Math.sin(yawDelta), Math.cos(yawDelta)) * lock,
    gap,
    roll,
  }
}

// Hold the last support in world space while the free leg catches the body.
// The second foot only closes once the first one has taken the load.
export type Closing = {
  start: number
  x: number
  z: number
  yaw: number
  feet: Contact[]
  first: number
  seconds: number
  destination?: { x: number; z: number; yaw: number }
}
export type Restart = { start: number; feet: Contact[] }
export function movingFoot(w: Walker, s: number, m: Motion): Contact {
  const next = strideFoot(w, s, m)
  if (!w.restart) return next
  const last = w.restart.feet[s < 0 ? 0 : 1]
  const t = ease((w.time - w.restart.start) / 0.155)
  const separation = Math.hypot(next.sole[0] - last.sole[0], next.sole[2] - last.sole[2])
  return {
    sole: [blend(last.sole[0], next.sole[0], t), 0, blend(last.sole[2], next.sole[2], t)],
    roll: blend(last.roll, next.roll, t),
    yaw: blend(last.yaw, next.yaw, t),
    gap: blend(last.gap, next.gap, t) + Math.min(0.053, separation * 0.21) * 4 * t * (1 - t),
  }
}
export function closing(w: Walker, m: Motion): Closing {
  const feet = [movingFoot(w, -1, m), movingFoot(w, 1, m)]
  const [a, b] = feet
  const free = (p: Contact) => p.gap + 0.12 * Math.abs(p.roll) + 0.05 * p.sole[2]
  return {
    start: w.time,
    x: w.x,
    z: w.z,
    yaw: w.yaw,
    feet,
    first: free(a) > free(b) ? -1 : 1,
    seconds: 0.17 + 0.023 * m.run,
  }
}
export function closingFoot(w: Walker, s: number, c: Closing): Contact {
  const p = c.feet[s < 0 ? 0 : 1]
  const t = clamp((w.time - c.start) / c.seconds - (s === c.first ? 0 : 0.91), 0, 1)
  const amount = ease(t)
  const dx = c.x - w.x,
    dz = c.z - w.z
  const yaw = w.yaw - c.yaw
  const x =
    p.sole[0] * Math.cos(yaw) + p.sole[2] * Math.sin(yaw) + Math.cos(w.yaw) * dx + Math.sin(w.yaw) * dz
  const z =
    p.sole[2] * Math.cos(yaw) - p.sole[0] * Math.sin(yaw) + Math.cos(w.yaw) * dz - Math.sin(w.yaw) * dx
  // A fast stop can take the hip beyond the stance leg's reach. Roll
  // over the ball of that foot before lifting it, never stretch the knee.
  const push =
    (1 - amount) * ease((z - 0.265) / 0.29) * ease((w.time - c.start) / 0.105) * (1 - ease(p.gap / 0.12))
  const target = c.destination
  // Keep the last foothold locked to the bike even while the controller
  // finishes decelerating and rotating during the final centimetres.
  const endYaw = target ? w.yaw - target.yaw : 0
  const ex = target ? target.x - w.x : 0,
    ez = target ? target.z - w.z : 0
  const homeX = s * 0.145,
    homeZ = -0.059 + s * 0.075
  const goalX =
    homeX * Math.cos(endYaw) + homeZ * Math.sin(endYaw) + ex * Math.cos(w.yaw) + ez * Math.sin(w.yaw)
  const goalZ =
    homeZ * Math.cos(endYaw) - homeX * Math.sin(endYaw) - ex * Math.sin(w.yaw) + ez * Math.cos(w.yaw)
  const height = Math.min(0.108, 0.31 * Math.hypot(x - goalX, z - goalZ))
  return {
    sole: [blend(x, goalX, amount), 0, blend(z, goalZ, amount)],
    roll: blend(p.roll * (1 - amount), Math.min(-0.925, p.roll), push),
    yaw: blend(p.yaw + yaw, endYaw, amount),
    gap: p.gap * (1 - amount) + 0.048 * push + height * Math.sin(Math.PI * t) ** 2,
  }
}
