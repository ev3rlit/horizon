/** The traveller's single bind pose. Metres, +Y up, -Z forward. */
import { approachFoot, approachWeight } from './approach'
import { skeleton } from '@everlight/articulation'
import { pose } from '@everlight/pose'
import { solveRigidChain } from 'everlight-engine/solver'
import { quat, transform, type Mat4, type Vec3, type Quat } from 'everlight-engine/spatial'
import { clamp, type Ground } from './terrain'
import { controls, gait, type Walker } from './walk'
import { movingFoot, closingFoot } from './stride'

export type Mount = Readonly<{
  x: number
  y: number
  z: number
  yaw: number
  bank: number
  seat: number
  side: number
  mode?: string
  pitch: number
  speed: number
}>
export const sides = [-1, 1] as const
const origin: Vec3 = [0, 0, 0]
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const mix = (a: Vec3, b: Vec3, t: number): Vec3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
]
const rot = (x = 0, y = 0, z = 0) => quat.fromEuler('YXZ', [x, y, z])
const swivel = (p: Vec3, q: Quat) => quat.rotateVector(q, p)
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
const phase = (t: number, a: number, b: number, c: number, d: number) =>
  smooth(a, b, t) * (1 - smooth(c, d, t))
export const names = (s: number) => {
  const side = s < 0 ? 'left' : 'right'
  return {
    arm: side + 'Arm',
    fore: side + 'Forearm',
    hand: side + 'Hand',
    thigh: side + 'Thigh',
    shin: side + 'Shin',
    foot: side + 'Foot',
  }
}
function character() {
  const joints: ReturnType<typeof skeleton.joint>[] = []
  const rest: Record<string, Vec3> = {}
  function place(id: string, parent: string | null, p: Vec3) {
    rest[id] = p
    joints.push(skeleton.joint(id, parent, { translation: parent ? sub(p, rest[parent]) : p }))
  }
  place('pelvis', null, [0, 0.94, 0])
  place('chest', 'pelvis', [0, 1.28, 0])
  place('head', 'chest', [0, 1.66, -0.027])
  for (const s of sides) {
    const key = names(s)
    place(key.thigh, 'pelvis', [s * 0.1, 0.94, 0])
    place(key.shin, key.thigh, [s * 0.1, 0.495, 0])
    place(key.foot, key.shin, [s * 0.1, 0.09, 0])
    place(key.arm, 'chest', [s * 0.202, 1.407, 0])
    place(key.fore, key.arm, [s * 0.202, 1.103, 0])
    place(key.hand, key.fore, [s * 0.202, 0.835, 0])
  }
  return { rig: skeleton.define('passage', joints), rest }
}
export const { rig, rest } = character()
export const jointKeys = rig.joints.map((j) => j.key)

// A planted sole reads the actual contact recorded by the walker. A released boot
// blends back onto its swing arc. Both sides use the same heightfield as the controller.
function step(s: number, w: Walker, ground: Ground, motion: ReturnType<typeof gait>) {
  const pivot = approachFoot(w, s)
  const foot = w.closing ? closingFoot(w, s, w.closing) : movingFoot(w, s, motion)
  const sole = pivot?.sole ?? foot.sole
  const yaw = pivot?.yaw ?? foot.yaw
  const roll = pivot ? 0 : foot.roll
  // The rocker pivots about a fixed point under the toe or heel.
  const lift = pivot?.lift ?? foot.gap + 0.146 * Math.abs(Math.sin(roll))
  const cs = Math.cos(w.yaw),
    sn = Math.sin(w.yaw)
  const sample = (z: number, x = 0) =>
    Math.max(
      -controls.wadeDepth,
      ground(
        w.x + cs * sole[0] - sn * sole[2] - Math.sin(w.yaw - yaw) * z + Math.cos(w.yaw - yaw) * x,
        w.z + sn * sole[0] + cs * sole[2] + Math.cos(w.yaw - yaw) * z + Math.sin(w.yaw - yaw) * x,
      ),
    )
  const pitch = clamp(Math.atan2(sample(-0.106) - sample(0.106), 0.212), -0.55, 0.55)
  const bank = clamp(
    Math.atan2((sample(0, 0.057) - sample(0, -0.057)) * Math.cos(pitch), 0.114),
    -0.34,
    0.34,
  )
  const planted = 1 - smooth(0.01, 0.144, lift)
  const rotation = rot(planted * pitch + roll, yaw, planted * bank)
  const pivotZ = 0.146 * Math.sign(roll) * (1 - Math.cos(roll))
  const bottom: Vec3 = [
    sole[0] + pivotZ * Math.sin(yaw),
    sample(0) - w.y + lift,
    sole[2] + pivotZ * Math.cos(yaw),
  ]
  return { rotation, ankle: add(bottom, swivel([0, 0.09, 0.059], rotation)) }
}
// Orient the knuckle line along the sloping crossbar in bike.wgsl. The IK
// endpoint is the wrist. The cylinder sits inside the curled glove.
const bar: Vec3 = [0.391, 0.171, 0.141]
const hold = (s: number) =>
  quat.multiply(
    rot(0, -s * Math.atan2(bar[2], bar[0]), s * Math.atan2(bar[1], Math.hypot(bar[0], bar[2]))),
    rot(Math.PI / 2),
  )
export function grip(s: number): Vec3 {
  const t = 0.315 / bar[0]
  return sub([s * 0.315, 0.463 + bar[1] * t, -0.72 + bar[2] * t], swivel([0, -0.023, 0.045], hold(s)))
}
export function handContact(seat: number, near: boolean, dismount: boolean) {
  if (dismount) return near ? smooth(0.002, 0.17, seat) : smooth(0.146, 0.471, seat)
  return near ? smooth(0.001, 0.256, seat) : smooth(0.115, 0.439, seat)
}
export const peg = (side: number): Vec3 => [side * 0.286, -0.052, 0.037]

/** The same function samples the intro, live walk, reversible seat transfer and banked flight.
 * Solve relative to the chassis while boarding, then put the whole pose in world space. */
export function sampleTraveller(w: Walker, b: Mount, ground: Ground, time: number) {
  const dismount = b.mode === 'dismount'
  const seat = b.seat
  const ride = smooth(0.16, 0.78, seat)
  // The near hand takes the load while the other reaches across the tank.
  // On exit the shoulders move toward the landing before the pelvis lifts.
  const brace = phase(seat, 0, dismount ? 0.161 : 0.25, 0.285, 0.618)
  const across = smooth(0.012, 0.708, seat)
  const unload = dismount ? phase(seat, 0.33, 0.57, 0.81, 1) : 0
  const release = dismount ? phase(seat, 0, 0.166, 0.18, 0.293) : 0
  const reach = phase(seat, 0.015, 0.27, 0.49, 0.93)
  const speed = seat > 0 ? 0 : (w.gaitSpeed ?? w.speed)
  const grade = w.grade ?? 0
  const motion = gait(speed, grade)
  const { walk, run } = motion
  const air = smooth(0, 23, Math.abs(b.speed)) * ride
  const swing = Math.cos(w.phase - 0.13) * walk
  const turn = clamp(w.turnRate / 4, -1, 1) * (approachWeight(w) * 0.6 || walk)
  const lift = phase(seat, 0.31, 0.525, 0.59, 0.966)
  const breath = Math.sin(2.45 * time) * 0.65 + Math.sin(1.42 * time) * 0.35
  const body = seat > 0 ? b : w
  const frame = transform.trs(
    [body.x, body.y, body.z],
    rot(seat > 0 ? b.pitch : 0, -body.yaw, seat > 0 ? -b.bank : 0),
    [1, 1, 1],
  )
  const start =
    seat > 0 && seat < 1 ? transform.applyPoint(transform.inverse(frame), [w.x, w.y, w.z]) : origin
  const solved: Record<string, Mat4> = {}
  function joint(name: string, point: Vec3, rotation: Quat = rot()) {
    solved[name] = transform.trs(point, rotation, [1, 1, 1])
  }
  function limb(
    base: string,
    hinge: string,
    tip: string,
    root: Vec3,
    goal: Vec3,
    pole: Vec3,
    end: Quat,
  ) {
    const chain = [base, hinge, tip].map((k) =>
      transform.translation(add(root, sub(rest[k], rest[base]))),
    )
    const { rows } = solveRigidChain(chain, pole, goal, 'clamp')
    joint(base, rows[0].position, rows[0].rotation)
    joint(hinge, rows[1].position, rows[1].rotation)
    joint(tip, rows[2].position, end)
  }
  const feet = sides.map((s) =>
    seat === 1 ? { rotation: rot(), ankle: peg(s) } : step(s, w, ground, motion),
  )
  const hipRot = rot(
    -0.086 * ride,
    (0.159 - 0.04 * run) * swing,
    0.029 * walk * Math.sin(w.phase - 0.41),
  )
  const socket = (s: number) => swivel(sub(rest[names(s).thigh], rest.pelvis), hipRot)
  const lateral =
    (approachFoot(w, 1)?.sway ?? 0) +
    (0.038 - 0.021 * run) * walk * Math.sin(w.phase + 0.12) +
    0.009 * (1 - walk) * Math.sin(0.97 * time)
  let height =
    0.929 +
    0.006 * breath -
    walk * (0.036 + 0.055 * run + (0.021 + 0.018 * run) * Math.cos(w.phase * 2 - 0.4 - 1.17 * run))
  // Lower the pelvis to accommodate the downhill foot without stretching either leg.
  for (const [i, s] of sides.entries()) {
    const [x, y, z] = feet[i].ankle
    const [hx, hy, hz] = socket(s)
    const span = Math.sqrt(Math.max(0.4, 0.849 ** 2 - (x - hx - lateral) ** 2 - (z - hz) ** 2))
    // Ease into the reach limit, so the knee does not snap straight at heel strike.
    const reach = y - hy + span
    const margin = Math.max(0, 0.035 - Math.abs(height - reach))
    height = Math.min(height, reach) - (margin * margin) / 0.14
  }
  const hip: Vec3 = [
    (start[0] + lateral) * (1 - across) + b.side * (0.047 * lift + 0.04 * unload - 0.103 * release),
    (start[1] + height) * (1 - ride) + 0.426 * ride + 0.204 * lift - 0.054 * brace,
    start[2] * (1 - ride) + 0.134 * ride - 0.102 * reach,
  ]
  const lean =
    0.028 +
    (0.031 + 0.24 * grade) * walk +
    0.104 * run +
    0.017 * walk * Math.sin(2 * w.phase - 0.32) +
    0.6155 * ride +
    0.236 * lift +
    0.524 * brace +
    0.085 * unload +
    (0.019 + 0.013 * air) * Math.sin(time * 4.2) * ride
  const twist =
    -(0.087 + 0.052 * run) * walk * Math.cos(w.phase - 0.36) -
    turn * 0.11 +
    0.025 * Math.sin(time * 0.89) * (1 - ride) +
    b.side * (0.72 * brace - 0.235 * lift)
  const tilt =
    (0.022 + 0.006 * run) * walk * Math.sin(w.phase - 0.08) -
    turn * 0.145 +
    b.side * (0.064 * lift - 0.085 * brace - 0.158 * unload - 0.052 * release) -
    0.11 * b.bank * ride
  const trunk = rot(-lean, twist, tilt)
  const spine = (p: Vec3) => add(hip, swivel(sub(p, rest.pelvis), trunk))
  joint('pelvis', hip, hipRot)
  joint('chest', spine(rest.chest), trunk)
  // The shell pivots above the collar. Its centre lines up with the original
  // riding helmet once the traveller has settled onto the seat.
  const look = rot(
    -lean * (0.21 + 0.23 * ride) +
      0.026 * Math.sin(2.4 * time) +
      0.009 * walk * Math.sin(w.phase * 2 - 0.76) +
      0.67 * grade * walk -
      0.028,
    0.13 * Math.sin(time * 0.69) * (1 - walk) * (1 - ride) -
      0.38 * b.bank * ride +
      twist * 0.16 +
      b.side * (0.397 * brace + 0.129 * unload) -
      turn * 0.2,
    tilt * 0.48,
  )
  const centre = spine(add(rest.head, [0, 0.086 * ride, -0.016 * ride]))
  joint('head', centre, look)

  for (const [i, s] of sides.entries()) {
    const k = names(s),
      near = s === b.side
    const support = feet[i]
    const leg = near ? smooth(0.093, 0.41, seat) : smooth(0.324, 0.773, seat)
    let ankle = mix(add(start, support.ankle), peg(s), leg)
    const arc = phase(seat, dismount ? 0.217 : 0.249, 0.523, 0.612, 0.845)
    if (near) ankle = add(ankle, [0, 0.118 * Math.sin(leg * Math.PI), -0.259 * Math.sin(leg * Math.PI)])
    else {
      // Rise clear of the rear pod before sweeping back over the saddle.
      const sweep = phase(seat, 0.312, 0.557, 0.581, 0.772)
      ankle = [
        ankle[0] + s * 0.14 * Math.sin(leg * Math.PI) * arc,
        ankle[1] + (0.702 - ankle[1]) * arc + 0.068 * phase(seat, 0.345, 0.46, 0.486, 0.58),
        ankle[2] + (0.764 - ankle[2]) * sweep,
      ]
      // Give the heel room to pass the rear cowling before turning in to land.
      ankle = add(ankle, [s * 0.137 * phase(seat, 0.57, 0.709, 0.74, 0.84), 0, 0])
    }
    // Open the knee outwards before lifting the boot. A pole that follows the
    // heel through the saddle can align with the thigh and flip the knee.
    const opening = mix(
      [s * (0.084 + 0.303 * ride), 0, -1],
      [s, 0.085, -0.175],
      near ? 0 : phase(seat, 0.365, 0.566, 0.618, 0.855),
    )
    const kneePole = near
      ? opening
      : mix(opening, [s * 0.08, -1, -0.58], phase(seat, 0.249, 0.364, 0.4, 0.6))
    const flat = quat.slerp(support.rotation, rot(0, -s * 0.12, 0), leg)
    const boot = near
      ? flat
      : quat.slerp(
          flat,
          rot(-1.02, -s * 0.23, 0),
          phase(seat, dismount ? 0.132 : 0.243, dismount ? 0.375 : 0.422, 0.535, 0.704),
        )
    if (!near && seat < 0.35) {
      const toe = swivel([0, -0.09, -0.204], boot)
      const baseline = swivel([0, -0.09, -0.204], support.rotation)
      ankle = add(ankle, [0, Math.max(0, baseline[1] - toe[1]) * (1 - smooth(0.219, 0.349, seat)), 0])
    }
    limb(k.thigh, k.shin, k.foot, add(hip, socket(s)), ankle, kneePole, boot)
    const shoulder = spine(rest[k.arm])
    // Elbow flexion trails the shoulder. The hand follows through on the
    // backswing rather than following a rigid pendulum with a fixed elbow.
    const beat = s * walk * Math.cos(w.phase + 0.11 + 0.29 * run)
    const lag = s * walk * Math.sin(w.phase + 0.19)
    const angle = 0.14 + 0.205 * run + beat * (0.289 + 0.328 * run)
    const lower = angle - 0.35 - 1.09 * run + (0.075 + 0.15 * run) * beat + (0.132 + 0.07 * run) * lag
    const arm: Vec3 = [
      s * (0.066 - 0.04 * run + (0.02 + 0.044 * run) * beat),
      -0.295 * Math.cos(angle) - 0.259 * Math.cos(lower),
      0.295 * Math.sin(angle) + 0.259 * Math.sin(lower),
    ]
    const reaching = handContact(seat, near, dismount)
    const handle = grip(s)
    let wrist = mix(add(shoulder, arm), handle, reaching)
    // Keep a small bend when the bar is still out of reach. Blend back to
    // the exact grip as the shoulder comes over it, without locking the elbow.
    if (reaching > 0 && seat < 0.6) {
      const distance = Math.hypot(...sub(wrist, shoulder))
      const slack = 0.045
      const excess = Math.max(0, distance - (0.572 - slack))
      const relaxed = distance - (excess * excess) / (excess + slack)
      const fade = phase(seat, 0, 0.099, 0.395, 0.6)
      if (distance > 0.572 - slack) wrist = mix(shoulder, wrist, 1 - (1 - relaxed / distance) * fade)
    }
    limb(
      k.arm,
      k.fore,
      k.hand,
      shoulder,
      wrist,
      mix([s * 0.27, -0.06, 1], [s * 0.47, -0.47, 0.88], reaching),
      quat.slerp(rot(-lower, 0, s * 0.04), hold(s), reaching),
    )
  }
  const resolved = pose.forward(pose.toLocal({ kind: 'resolved', skeleton: rig, globals: solved }))
  const globals = Object.fromEntries(
    jointKeys.map((k) => [k, transform.compose(frame, resolved.globals[k])]),
  )
  return { globals, frame, dismount }
}
