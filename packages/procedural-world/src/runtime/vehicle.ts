import { z } from 'zod'
import type { Anchor } from 'everlight-engine/geometry'
import { EngineFault, issue } from 'everlight-engine/result'

export type Support = {
  height: number
  normal: readonly [number, number, number]
  surface: string
  key: readonly string[]
  anchor?: Anchor
}
type Barrier = {
  minX: number
  maxX: number
  minY: number
  maxY: number
  minZ: number
  maxZ: number
  key: readonly string[]
}
export type DriveGround = {
  ground(x: number, z: number): Support | undefined
  /** Optional extra layers indexed independently of the ground height field. */
  layers?(x: number, z: number): readonly Support[]
  wheelSamples?(x: number, z: number, fx: number, fz: number, r: number): readonly number[]
  obstacles?: readonly Barrier[]
}
export type DriveWorld = DriveGround & {
  main: {
    point(s: number, t: number): { x: number; z: number }
    at(s: number): { fx: number; fz: number }
  }
}
export const vehicle = Object.freeze({
  mass: 2400,
  gravity: 9.81,
  height: 0.78,
  front: 0.54,
  pitchInertia: 4800,
  rollInertia: 1020,
  stiffness: 42000,
  damping: 3800,
  travel: 0.14,
  forward: 25,
  reverse: 6,
  acceleration: 3,
  brake: 6,
  grip: Object.freeze({ asphalt: 0.9, yard: 0.9, gravel: 0.55, soil: 0.45 }),
})
export type Chassis = {
  frontZ: number
  rearZ: number
  halfTrack: number
  radius: number
  halfWidth: number
  nose: number
  tail: number
}
export const talusChassis = (bedLength = 1580): Chassis => ({
  frontZ: -1.65,
  rearZ: 1.75 + (bedLength - 1580) / 1000,
  halfTrack: 0.8337,
  radius: 0.405,
  halfWidth: 1.07,
  nose: 2.69,
  tail: 2.75 + (bedLength - 1580) / 1000,
})
export const controlSchema = z.strictObject({
  steerRad: z.number().min(-0.55).max(0.55),
  throttle: z.number().min(0).max(1),
  brake: z.number().min(0).max(1),
  gear: z.enum(['forward', 'reverse']),
})
export const inputSchema = controlSchema.extend({ step: z.int().positive(), seq: z.int().positive() })
export type DriveControl = z.infer<typeof controlSchema>
export type DriveInput = z.infer<typeof inputSchema>
const vec3 = z.tuple([z.number(), z.number(), z.number()])
const contact = z.strictObject({
  x: z.number(),
  y: z.number(),
  z: z.number(),
  hubY: z.number(),
  point: vec3,
  normal: vec3,
  surface: z.string(),
  key: z.array(z.string()),
  anchor: z
    .strictObject({
      key: z.string(),
      topology: z.union([z.string(), z.int()]),
      face: z.string(),
      bary: vec3,
      offset: z.number(),
    })
    .optional(),
  steerRad: z.number(),
  load: z.number().nonnegative(),
  compression: z.number(),
  supported: z.boolean(),
})
export const driveSchema = z.strictObject({
  step: z.int().nonnegative(),
  cutId: z.string(),
  publication: z.int().nonnegative(),
  lastInputSeq: z.int().nonnegative(),
  command: controlSchema,
  rearXZ: z.tuple([z.number(), z.number()]),
  yawRad: z.number(),
  vMps: z.number(),
  body: z.strictObject({
    y: z.number(),
    pitch: z.number(),
    roll: z.number(),
    vy: z.number(),
    pitchRate: z.number(),
    rollRate: z.number(),
  }),
  contacts: z.array(contact).length(4),
  wheelPhase: z.array(z.number()).length(4),
  carOrigin: vec3,
  wheelbase: z.number().positive(),
  rearZ: z.number(),
  mode: z.enum(['drive', 'collision', 'pending']),
  barrier: z.array(z.string()),
})
export type DriveState = z.infer<typeof driveSchema>
type Body = DriveState['body']
type Wheel = DriveState['contacts'][number]
export type DrivePose = { rearXZ: [number, number]; yawRad: number }
export const HZ = 120
const dt = 1 / HZ
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x))
const reject = (key: string): never => {
  throw new EngineFault(issue('pw.contact', { path: [key] }))
}
const side = (index: number) => (index % 2 === 0 ? -1 : 1)
const geometry = (d: Chassis) => d.rearZ - d.frontZ
const arm = (d: Chassis, i: number) => geometry(d) * ((i < 2 ? 1 : 0) - vehicle.front)
const grip = (surface: string) =>
  Object.hasOwn(vehicle.grip, surface)
    ? vehicle.grip[surface as keyof typeof vehicle.grip]
    : vehicle.grip.soil
const rank = (s: Support) => {
  const order = ['junction', 'asphalt', 'yard', 'gravel', 'soil'].indexOf(s.surface)
  return order < 0 ? 5 : order
}

/** Select the highest reachable support in the requested vertical interval. */
export function supportAt(
  world: DriveGround,
  x: number,
  z: number,
  min: number,
  max: number,
  previous?: readonly string[],
) {
  const land = world.ground(x, z)
  const candidates = world.layers?.(x, z)
  const valid = (q: Support) => {
    if (!Number.isFinite(q.height) || !q.normal.every(Number.isFinite)) reject('height')
    return q.height >= min && q.height <= max && q.normal[1] > 0
  }
  if (!candidates?.length) return land && valid(land) ? land : undefined
  const previousKey = JSON.stringify(previous)
  const score = (s: Support) => (JSON.stringify(s.key) === previousKey ? -2 : rank(s))
  return [...candidates, ...(land ? [land] : [])]
    .filter(valid)
    .sort(
      (a, b) =>
        b.height - a.height ||
        score(a) - score(b) ||
        (JSON.stringify(a.key) < JSON.stringify(b.key) ? -1 : 1),
    )[0] as Support | undefined
}

const hubXZ = (p: DrivePose, d: Chassis, i: number) => {
  const l = i < 2 ? geometry(d) : 0,
    w = side(i) * d.halfTrack,
    c = Math.cos(p.yawRad),
    s = Math.sin(p.yawRad)
  return [p.rearXZ[0] + w * c + l * s, p.rearXZ[1] + w * s - l * c] as const
}
function sample(
  world: DriveGround,
  p: DrivePose,
  d: Chassis,
  i: number,
  steerRad: number,
  previous?: Wheel,
  initialHubY?: number,
): Wheel {
  const [x, z] = hubXZ(p, d, i)
  const r = d.radius,
    fx = Math.sin(p.yawRad + steerRad),
    fz = -Math.cos(p.yawRad + steerRad)
  const evaluate = (distance: number) => {
    const xx = x + distance * fx,
      zz = z + distance * fz
    const h = previous?.hubY ?? initialHubY
    const q = supportAt(
      world,
      xx,
      zz,
      h === undefined ? -Infinity : h - r - 0.48,
      h === undefined ? Infinity : h + r * 0.5,
      previous?.key,
    )
    if (!q) return
    return { q, xx, zz, hub: q.height + Math.sqrt(Math.max(0, r * r - distance * distance)) }
  }
  let best = evaluate(0)
  const slope = (q: Support) => -(q.normal[0] * fx + q.normal[2] * fz) / q.normal[1]
  const inspect = (q: ReturnType<typeof evaluate>) => {
    if (q && (!best || best.hub < q.hub)) best = q
  }
  const mid = best
  for (const sign of [-1, 1]) {
    const end = evaluate(sign * r * 0.5)
    inspect(end)
    // Across a material step, locate the boundary on both sides of the discontinuity.
    if (end && mid && end.q.surface !== mid.q.surface) {
      let low = 0,
        high = sign * r * 0.5
      for (let n = 0; n < 9; n++) {
        const u = (low + high) * 0.5,
          a = evaluate(u)
        inspect(a)
        if (a?.q.surface === mid.q.surface) low = u
        else high = u
      }
    }
  }
  if (world.wheelSamples) {
    for (const t of world.wheelSamples(x, z, fx, fz, r)) {
      if (!Number.isFinite(t) || Math.abs(t) > r / 2) reject('sample')
      inspect(evaluate(t))
    }
  }
  if (best) {
    const m = slope(best.q)
    if (Math.abs(m) > 1e-10) inspect(evaluate(clamp((r * m) / Math.hypot(1, m), -r * 0.5, r * 0.5)))
  }
  const y = best?.q.height ?? previous?.y ?? 0
  return {
    x,
    y,
    z,
    point: [best?.xx ?? x, y, best?.zz ?? z],
    hubY: best?.hub ?? previous?.hubY ?? r,
    normal: best ? [...best.q.normal] : [0, 1, 0],
    surface: best?.q.surface ?? 'air',
    key: best ? [...best.q.key] : [],
    ...(best?.q.anchor && {
      anchor: { ...best.q.anchor, bary: [...best.q.anchor.bary] as [number, number, number] },
    }),
    steerRad,
    load: 0,
    compression: 0,
    supported: !!best,
  }
}
function restHub(d: Chassis, b: Body, i: number) {
  return b.y - vehicle.height + arm(d, i) * b.pitch + d.halfTrack * side(i) * b.roll + d.radius
}

// A bump stop constrains vertical motion at the wheel, not forward travel.
// Project the chassis along the contact impulse using its mass and angular inertias.
function constrainTravel(d: Chassis, b: Body, wheels: Wheel[]) {
  const { mass, pitchInertia, rollInertia, travel } = vehicle
  let corrected = false
  for (const [i, w] of wheels.entries()) {
    if (!w.supported) continue
    const excess = w.hubY - restHub(d, b, i) - travel
    if (excess <= 0) continue
    corrected = true
    const l = arm(d, i),
      x = side(i) * d.halfTrack
    const effectiveMass = 1 / (1 / mass + (l * l) / pitchInertia + (x * x) / rollInertia)
    const lift = excess * effectiveMass
    b.y += lift / mass
    b.pitch += (l * lift) / pitchInertia
    b.roll += (x * lift) / rollInertia
    const closing = Math.max(0, -(b.vy + l * b.pitchRate + x * b.rollRate))
    const impulse = closing * effectiveMass
    b.vy += impulse / mass
    b.pitchRate += (l * impulse) / pitchInertia
    b.rollRate += (x * impulse) / rollInertia
  }
  // Correcting one corner can lower a previous corner. A final vertical
  // correction satisfies all four limits without adding rebound velocity.
  if (corrected) {
    for (const [i, w] of wheels.entries()) {
      if (w.supported) b.y += Math.max(0, w.hubY - restHub(d, b, i) - travel)
    }
  }
}

function loadWheel(d: Chassis, b: Body, i: number, w: Wheel, prior?: Wheel): Wheel {
  const h = restHub(d, b, i)
  const e = w.hubY - h
  if (!w.supported || e < -vehicle.travel)
    return { ...w, supported: false, hubY: h - vehicle.travel, load: 0, compression: -vehicle.travel }
  const compression = clamp(e, -vehicle.travel, vehicle.travel)
  const damping = prior?.supported ? (vehicle.damping * (compression - prior.compression)) / dt : 0
  const resting = (vehicle.mass * vehicle.gravity * (i < 2 ? vehicle.front : 1 - vehicle.front)) / 2
  return { ...w, compression, load: Math.max(0, resting + vehicle.stiffness * compression + damping) }
}
function origin(p: DrivePose, b: Body, d: Chassis): [number, number, number] {
  const l = vehicle.front * geometry(d),
    a = d.rearZ - l
  const forward = l + a * Math.cos(b.pitch) + vehicle.height * Math.cos(b.roll) * Math.sin(b.pitch),
    right = vehicle.height * Math.sin(b.roll)
  const y = b.y - vehicle.height * Math.cos(b.roll) * Math.cos(b.pitch) + a * Math.sin(b.pitch)
  const c = Math.cos(p.yawRad),
    s = Math.sin(p.yawRad)
  return [p.rearXZ[0] + s * forward + c * right, y, p.rearXZ[1] - c * forward + s * right]
}
export function initialState(
  world: DriveGround,
  p: DrivePose,
  d: Chassis,
  v: number,
  cutId: string,
  publication: number,
  initialHeight?: number | readonly number[],
): DriveState {
  const w = [0, 1, 2, 3].map((i) => {
    // The primary road, or an explicit vertical hint, disambiguates a stacked spawn.
    const height =
      typeof initialHeight === 'number'
        ? initialHeight
        : (initialHeight?.[i] ?? (world.layers ? world.ground(...hubXZ(p, d, i))?.height : undefined))
    return sample(world, p, d, i, 0, undefined, height === undefined ? undefined : height + d.radius)
  })
  if (w.some((x) => !x.supported)) reject('spawn')
  const [a, b, c, e] = w.map((q) => q.hubY - d.radius),
    front = (a + b) / 2,
    rear = (c + e) / 2
  const wheelbase = geometry(d)
  const body = {
    y: vehicle.height + front * vehicle.front + rear * (1 - vehicle.front),
    pitch: (front - rear) / wheelbase,
    roll: (b - a + e - c) / (d.halfTrack * 4),
    vy: 0,
    pitchRate: 0,
    rollRate: 0,
  }
  const contacts = w.map((q, i) => loadWheel(d, body, i, q))
  if (contacts.some((q) => Math.abs(q.compression) >= vehicle.travel) || collision(world, p, p, body, d))
    reject('spawn')
  return {
    ...p,
    body,
    contacts,
    step: 0,
    vMps: v,
    cutId,
    publication,
    command: { steerRad: 0, throttle: 0, brake: 0, gear: v < 0 ? 'reverse' : 'forward' },
    wheelPhase: [0, 0, 0, 0],
    lastInputSeq: 0,
    mode: 'drive',
    rearZ: d.rearZ,
    wheelbase,
    carOrigin: origin(p, body, d),
    barrier: [],
  }
}

// Sweep a conservative footprint over a tick. Four separating axes (world X,Z and
// vehicle right/forward) avoid the excessive clearance of a rotated world AABB.
function collision(world: DriveGround, p: DrivePose, q: DrivePose, b: Body, d: Chassis) {
  if (!world.obstacles?.length) return
  const yaw = (p.yawRad + q.yawRad) * 0.5,
    c = Math.cos(yaw),
    s = Math.sin(yaw)
  const length = (d.tail + d.nose) / 2,
    offset = d.rearZ + (d.nose - d.tail) / 2
  const dx = q.rearXZ[0] - p.rearXZ[0],
    dz = q.rearXZ[1] - p.rearXZ[1]
  const delta = Math.abs(q.yawRad - p.yawRad) * (length + Math.abs(offset) + d.halfWidth) * 0.5
  const cx = p.rearXZ[0] + dx / 2 + offset * s,
    cz = p.rearXZ[1] + dz / 2 - offset * c
  const half = d.halfWidth + Math.abs(c * dx + s * dz) / 2 + delta,
    long = length + Math.abs(s * dx - c * dz) / 2 + delta
  const w = Math.abs(c) * half + Math.abs(s) * long,
    h = Math.abs(c) * long + Math.abs(s) * half
  for (const obstacle of world.obstacles) {
    if (
      obstacle.minX > cx + w ||
      obstacle.maxX < cx - w ||
      obstacle.minZ > cz + h ||
      obstacle.maxZ < cz - h ||
      obstacle.maxY < b.y - vehicle.height ||
      obstacle.minY > b.y + 1.3
    )
      continue
    const a = (obstacle.maxX - obstacle.minX) * 0.5,
      e = (obstacle.maxZ - obstacle.minZ) * 0.5,
      x = obstacle.minX + a - cx,
      z = obstacle.minZ + e - cz
    if (
      Math.abs(c * x + s * z) <= half + Math.abs(c) * a + Math.abs(s) * e &&
      Math.abs(s * x - c * z) <= long + Math.abs(s) * a + Math.abs(c) * e
    )
      return obstacle
  }
}
function suspension(state: DriveState, d: Chassis, a: number, curve: number) {
  const { mass, gravity, height, pitchInertia, rollInertia } = vehicle
  const { body, contacts, vMps } = state
  let force = -mass * gravity,
    pitch = mass * height * a,
    roll = mass * height * vMps * vMps * curve
  contacts.forEach(({ load }, i) => {
    force += load
    pitch += arm(d, i) * load
    roll += side(i) * d.halfTrack * load
  })
  const vy = body.vy + (force * dt) / mass,
    pitchRate = body.pitchRate + (dt * pitch) / pitchInertia,
    rollRate = body.rollRate + (dt * roll) / rollInertia
  return {
    vy,
    pitchRate,
    rollRate,
    y: body.y + dt * vy,
    pitch: body.pitch + dt * pitchRate,
    roll: body.roll + dt * rollRate,
  }
}

/** One fixed step driven by controls and contact samples. No course or position readback. */
export function stepVehicle(
  world: DriveGround,
  d: Chassis,
  p: DriveState,
  input?: DriveInput,
): DriveState {
  const { vMps: v, wheelbase: L, contacts } = p
  const command = input
    ? controlSchema.parse({
        steerRad: input.steerRad,
        throttle: input.throttle,
        brake: input.brake,
        gear: input.gear,
      })
    : p.command
  const { steerRad, throttle, brake, gear } = command
  const traction = contacts.reduce((t, c) => t + grip(c.surface) * c.load, 0) / vehicle.mass
  const limit = traction / Math.max(v * v, 1e-12)
  const k = clamp(Math.tan(steerRad) / L, -limit, limit)
  const tire = Math.sqrt(Math.max(0, traction * traction - (v * v * k) ** 2))
  const front = contacts.filter((c, i) => i < 2 && c.supported),
    rear = contacts.filter((c, i) => i >= 2 && c.supported)
  const mean = (a: Wheel[]) => a.reduce((s, q) => s + q.hubY, 0) / a.length
  const dh = front.length && rear.length ? mean(front) - mean(rear) : 0
  const gravity = (-vehicle.gravity * dh) / Math.hypot(L, dh)
  const drive = brake
    ? 0
    : Math.min(throttle * vehicle.acceleration, tire) * (gear === 'reverse' ? -1 : 1)
  const free = v + (gravity + drive) * dt
  const speed = clamp(
    Math.sign(free) * Math.max(0, Math.abs(free) - dt * Math.min(vehicle.brake * brake, tire)),
    -vehicle.reverse,
    vehicle.forward,
  )
  const distance = (speed + v) * 0.5 * dt
  const halfAngle = k * distance * 0.5,
    chord = distance * (Math.abs(halfAngle) < 1e-9 ? 1 : Math.sin(halfAngle) / halfAngle)
  const angle = p.yawRad + halfAngle
  const q: DrivePose = {
    rearXZ: [p.rearXZ[0] + Math.sin(angle) * chord, p.rearXZ[1] - Math.cos(angle) * chord],
    yawRad: angle + halfAngle,
  }
  const body = suspension(p, d, (speed - v) / dt, k)
  const next = { step: p.step + 1, command, lastInputSeq: input?.seq ?? p.lastInputSeq }
  if (p.mode === 'collision' && speed === 0) return { ...p, ...next }
  const obstacle = collision(world, p, q, body, d)
  if (obstacle) return { ...p, ...next, vMps: 0, mode: 'collision', barrier: [...obstacle.key] }
  const wheelPhase = p.wheelPhase.map((phase, i) =>
    contacts[i].supported
      ? phase - (distance * Math.hypot(1 - side(i) * d.halfTrack * k, i < 2 ? L * k : 0)) / d.radius
      : phase,
  )
  const wheels = contacts.map((prior, i) => {
    const steer = i < 2 ? Math.atan2(L * k, 1 - side(i) * d.halfTrack * k) : 0
    return sample(world, q, d, i, steer, prior)
  })
  // Only a rise in the support itself can block the path. Check the surface
  // height even when the tire first touches the ledge away from its center.
  const stopped = wheels.find(
    (w, i) =>
      w.supported &&
      w.y - (contacts[i].supported ? contacts[i].y : contacts[i].hubY - d.radius) > vehicle.travel &&
      w.y + d.radius - restHub(d, body, i) > vehicle.travel,
  )
  if (stopped) return { ...p, ...next, vMps: 0, mode: 'collision', barrier: stopped.key }
  constrainTravel(d, body, wheels)
  for (const [i, w] of wheels.entries()) wheels[i] = loadWheel(d, body, i, w, contacts[i])
  return {
    ...p,
    ...next,
    ...q,
    body,
    carOrigin: origin(q, body, d),
    mode: 'drive',
    barrier: [],
    contacts: wheels,
    wheelPhase,
    vMps: speed,
  }
}
