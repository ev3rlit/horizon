import * as trajectory from '@everlight/trajectory/predict'
import { clamp, mix, smooth, tau } from './savanna.js'
import { feedingRig } from './feeding.js'

const { sin, cos, hypot, atan2, min, max, abs, sqrt } = Math
export const strideSpan = (age) => 2.16 + 0.53 * age

// Each row describes a pose at the apex, in hip-relative metres on the calf.
// For each pair: leading and trailing hoof [reach, lift, toe pitch].
const jumps = [
  {
    name: 'pounce',
    pitch: 0.16,
    bank: 0.08,
    neck: -0.19,
    feet: [
      [0.59, 0.206, 0.31],
      [0.32, 0.285, 0.12],
      [-0.49, 0.18, -0.55],
      [-0.37, 0.24, -0.72],
    ],
  },
  {
    name: 'tuck',
    pitch: 0.06,
    bank: -0.13,
    neck: 0.06,
    feet: [
      [-0.13, 0.42, -1.16],
      [-0.19, 0.36, -1.05],
      [0.21, 0.33, -0.4],
      [0.09, 0.3, -0.4],
    ],
  },
  {
    name: 'kick',
    pitch: -0.24,
    bank: 0.07,
    neck: 0.02,
    feet: [
      [0.21, 0.22, 0.06],
      [0.03, 0.29, -0.48],
      [-0.743, 0.434, -0.83],
      [-0.65, 0.54, -1.08],
    ],
  },
  {
    name: 'skip',
    pitch: 0.115,
    bank: 0.16,
    neck: -0.08,
    feet: [
      [0.43, 0.24, 0.21],
      [-0.23, 0.36, -1.03],
      [0.24, 0.24, -0.36],
      [-0.39, 0.22, -0.66],
    ],
  },
]

// The game owns gravity, anticipation, poses, and when to land.
export const gravity = 9.80665
export function takeoff(serial, size) {
  const pose = jumps[serial % jumps.length],
    side = serial % 3 === 1 ? -1 : 1
  const peak = (0.69 + 0.078 * sin(serial * 2.4)) * size
  const velocity = sqrt(2 * gravity * peak)
  const launch = [0, velocity, 0],
    acceleration = [0, -gravity, 0]
  let origin, landed
  return (elapsed, ground) => {
    const t = elapsed - 0.13
    if (t <= 0 || origin === undefined) origin = ground
    const y = trajectory.predict([0, origin, 0], launch, max(0, t), acceleration)[1] - ground
    if (t > velocity / gravity && y <= 0) landed ??= elapsed
    const after = landed === undefined ? 0 : elapsed - landed
    if (after >= 0.255) return
    const rise = t > 0 && landed === undefined ? max(0, y) : 0
    const progress = clamp((t * gravity) / (2 * velocity))
    const air = smooth(rise / (peak * 0.46))
    // Push down, extend from the ground, then absorb the landing at the knees.
    const crouch = t < 0 ? sin(Math.PI * smooth(elapsed / 0.13)) : sin(Math.PI * smooth(after / 0.255))
    const weight = smooth(elapsed / 0.066) * (1 - smooth(after / 0.255))
    return {
      pose,
      side,
      progress,
      rise,
      air,
      crouch,
      weight,
      landed: landed !== undefined,
      twist: side * (1 + 0.21 * sin(serial * 1.84)),
      kick: sin(Math.PI * progress) * air,
    }
  }
}

// Rotate from the bind segment to the posed segment in the forward/up plane.
function segment([f, y], [toF, toY], angle) {
  const c = cos(angle),
    s = sin(angle)
  return [c, s, toF - f * c + y * s, toY - f * s - y * c]
}
function link(a, b, c, d) {
  return segment(a, c, atan2(d[1] - c[1], d[0] - c[0]) - atan2(b[1] - a[1], b[0] - a[0]))
}
const forward = (m, f, y) => m[0] * f - m[1] * y + m[2]
const up = (m, f, y) => m[1] * f + m[0] * y + m[3]
const length = (a, b) => hypot(a[0] - b[0], a[1] - b[1])

// Solve the two rigid links with opposite pole directions at wrist/hock.
// The shoulder slides under the coat when a load-bearing leg reaches full length.
function chain(bind, body, ankle, roll, front) {
  const [hip, knee, hoof] = bind,
    a = length(hip, knee),
    b = length(knee, hoof)
  const f = forward(body, ...hip),
    dx = ankle[0] - f
  const y = min(up(body, ...hip), ankle[1] + sqrt(max(0, (a + b - 0.003) ** 2 - dx * dx)))
  const dy = ankle[1] - y,
    r = hypot(dx, dy)
  const along = (a * a - b * b + r * r) / (2 * r),
    pole = (front ? 1 : -1) * sqrt(max(0, a * a - along * along))
  const elbow = [f + (along * dx - pole * dy) / r, y + (along * dy + pole * dx) / r]
  return [segment(hoof, ankle, roll), link(knee, hoof, elbow, ankle), link(hip, knee, [f, y], elbow)]
}

function legPose({ key, offset, duty: contact, joints }, rig, body, { phase, age, jump }, run) {
  const { size, leg } = rig,
    front = key[0] === 'F',
    side = key[1] === 'L' ? -1 : 1
  const bind = joints.map(([f, y]) => [f * size, y * size + leg * smooth((y - 0.164) / 0.496)])
  const [root, , hoof] = bind,
    p = (phase + offset) % 1
  const duty = contact - (front ? 0.032 : 0.014) * (1 - age)
  const u = clamp((p - duty) / (1 - duty))
  const arc = sin(Math.PI * u) ** 2
  const stride = strideSpan(age) * size
  // While planted, this offset cancels exactly the distance travelled by the body.
  const advance = stride * (duty / 2 - p + smooth(u))
  const gathered = smooth((p - duty) / 0.115) * smooth((1 - p) / 0.11)
  const spring = (front ? 0.295 : 0.205) * arc + 0.075 * gathered
  const toe = arc * (front ? -1.04 : -0.61) + 0.29 * sin(tau * (u - 0.6)) * gathered
  let f = mix(hoof[0], root[0] + advance, run)
  let lift = spring * size * run,
    roll = toe * run
  let spread = side * (front ? -0.018 : 0.05) * size * gathered * run
  if (jump) {
    const { pose, kick, progress } = jump
    const [reach, tuck, flex] = pose.feet[(front ? 0 : 2) + Number(side !== jump.side)]
    const anticipation = (front ? 1 : -1) * 0.2 * (1 - 2 * progress)
    f = mix(f, root[0] + (reach + anticipation) * size, kick)
    lift = mix(lift, tuck * size, kick)
    roll = mix(roll, flex, kick)
    spread += side * 0.072 * size * kick
  }
  const ankle = [f, hoof[1] + lift]
  return { bones: chain(bind, body, ankle, roll, front), spread }
}

export function articulate(vertices, neutral, rest, groups, headWeights, athletics, rigs, state, drive) {
  const { age, phase, jump } = state
  const rig = feedingRig(rigs, age),
    { size, leg, shoulder, poll } = rig
  const w = jump?.weight ?? 0,
    kick = jump?.kick ?? 0,
    run = drive * (1 - w)
  const blend = run + w
  const p = tau * phase
  // Slightly exaggerate the gathered suspension in the calf. The
  // mature animal transfers its weight with a shorter, flatter stride gap.
  const lastToe = 0.935 - 0.032 * (1 - age)
  const suspension = sin(Math.PI * clamp((phase - lastToe) / (1 - lastToe))) ** 2
  const heave = run * (0.046 * cos(2 * p + 0.47) - 0.017 + 0.043 * (1 - age) * cos(p + 0.18))
  const pitch =
    run * 0.139 * cos(p - 1.04) + kick * ((jump?.pose.pitch ?? 0) + 0.36 * (0.5 - (jump?.progress ?? 0)))
  const bank = run * 0.043 * sin(p - 0.75) + kick * (jump?.pose.bank ?? 0) * (jump?.twist ?? 0)
  const dip = 0.147 * (jump?.crouch ?? 0)
  const hip = 0.87 * size + leg
  const body = segment([0, hip], [0, hip + size * (heave - dip)], pitch)
  const neck = run * (0.096 * cos(p - 0.38) - 0.131) - pitch * 0.51 + kick * (jump?.pose.neck ?? 0)
  const nod = -0.66 * neck - 0.46 * pitch + 0.105 * kick
  const skull = segment(poll, poll, nod)
  const legs = athletics.legs.map((l) => legPose(l, rig, body, state, drive * (1 - (jump?.air ?? 0))))
  const tail = segment(
    [-0.51 * size, hip + 0.1 * size],
    [-0.51 * size, hip + 0.1 * size],
    -(0.9 + 0.23 * sin(p - 0.48)) * run - 0.92 * kick,
  )
  for (let i = 0; i < groups.length; i++) {
    const k = i * 3,
      v = i * 12
    const x = neutral[k],
      y = neutral[k + 1],
      f = -neutral[k + 2]
    const a = rest[k],
      b = rest[k + 1],
      c = rest[k + 2]
    let ff = f,
      yy = y
    if (groups[i] === 2) {
      const tip = smooth((0.971 - b) / 0.2)
      ff = mix(f, forward(tail, f, y), tip)
      yy = mix(y, up(tail, f, y), tip)
    } else if (b > 1 || headWeights[i]) {
      const h = headWeights[i] / 255
      const q = mix(f, forward(skull, f, y), h) - shoulder[0]
      const r = mix(y, up(skull, f, y), h) - shoulder[1]
      const tilt = neck * smooth((b - 0.42 * c - 1.105) / 0.34)
      ff = shoulder[0] + cos(tilt) * q - sin(tilt) * r
      yy = shoulder[1] + sin(tilt) * q + cos(tilt) * r
    }
    let hf = forward(body, ff, yy),
      hy = up(body, ff, yy)
    let hx = x * cos(bank) - (hy - hip) * sin(bank)
    hy = hip + (hy - hip) * cos(bank) + x * sin(bank)
    if (groups[i] === 1 && b < 0.9) {
      const { bones, spread } = legs[Number(a > 0) + 2 * Number(c > 0)]
      const j = b < 0.25 ? 0 : b < 0.5 ? 1 : 2
      const t = j === 0 ? smooth((b - 0.084) / 0.097) : smooth((b - 0.32) / 0.155)
      const first = bones[j],
        second = bones[min(2, j + 1)]
      const lateral = smooth(abs(a) / 0.105) * smooth(abs(c) / 0.194)
      const influence = (1 - smooth((b - 0.605) / 0.295)) * mix(1, lateral, smooth((b - 0.5) / 0.093))
      hf = mix(hf, mix(forward(first, f, y), forward(second, f, y), t), influence)
      hy = mix(hy, mix(up(first, f, y), up(second, f, y), t), influence)
      hx = mix(hx, x + spread * (1 - smooth((b - 0.21) / 0.58)), influence)
    }
    vertices[v] = mix(vertices[v], hx, blend)
    vertices[v + 1] = mix(vertices[v + 1], hy + run * size * (0.064 - 0.05 * age) * suspension, blend)
    vertices[v + 2] = mix(vertices[v + 2], -hf, blend)
  }
}
