import { gait } from '@everlight/locomotion'
import type { Mesh } from '@everlight/rendering/host'
import { solveRigidChain } from 'everlight-engine/solver'
import { quat, transform, type Mat4, type Quat, type Vec3 } from 'everlight-engine/spatial'
import { curve } from 'everlight-engine/curves'
import { time } from 'everlight-engine/time'

export const period = 1.3
const stride = 0.56
const tau = 2 * Math.PI
// A lateral sequence walk. The hind foot touches down before its partner.
// The longer fore stance leaves a short window when all four feet support.
const lead = 0.14
const swingCurve = (...keys: [number, number][]) =>
  curve.hermite(
    keys.map(([x, y]) => ({ x, y })),
    'swing',
    'rad',
  )
const fore = {
  duty: 0.72,
  height: 0.119,
  crest: 0.4,
  timing: 0.01,
  roll: swingCurve([0, 0], [0.32, -0.58], [0.81, 0.13], [1, 0]),
}
const hind = {
  duty: 0.68,
  height: 0.072,
  crest: 0.54,
  timing: -0.04,
  roll: swingCurve([0, 0], [0.37, -0.29], [0.78, 0.07], [1, 0]),
}
export const haltPhase = (lead + hind.duty - 0.5) / 2
const walk = gait.define(1 / period, [
  gait.limb('FL', 1 - lead, fore.duty),
  gait.limb('FR', 0.5 - lead, fore.duty),
  gait.limb('HL', 0, hind.duty),
  gait.limb('HR', 0.5, hind.duty),
])

// The fore hoof hangs below the folded wrist, then reaches out heel first.
// Hind feet swing flatter and leave the ground earlier. The narrow end of
// each arc eases into a fixed stance with zero vertical and angular speed.
function swing(profile: typeof fore, u: number) {
  const { crest, timing, height } = profile
  const [, , advance] = gait.footTrajectory([0, 0, 0], [0, 0, -stride], 1, u + 4 * timing * u * (1 - u))
  const t = u < crest ? u / crest : (1 - u) / (1 - crest)
  const ease = 1 - 0.6 * (1 - t) ** 2
  return {
    advance,
    lift: height * t * t * (3 - 2 * t) * ease,
    roll: curve.sample(profile.roll, u) * ease,
  }
}

// Bind at the shoulder/hip, knee/hock and top of the hoof in body.ts.
// The staggered feet of the standing pose are not the centres of the strides.
const legs = walk.limbs.map((limb) => {
  const front = limb.key[0] === 'F',
    side = limb.key[1] === 'L' ? -1 : 1
  const x = side * (front ? 0.133 : 0.135),
    z = front ? -0.263 : 0.261
  const foot = z + (front ? side * 0.058 - 0.028 : side * 0.049 + 0.034)
  const rest: Vec3[] = [
    [x, 0.87, z],
    [x, 0.396, z + (front ? -0.021 : 0.058)],
    [x, 0.078, foot],
  ]
  const frames = rest.map(transform.translation)
  const length = (a: Vec3, b: Vec3) => Math.hypot(a[1] - b[1], a[2] - b[2])
  const reach = length(rest[0], rest[1]) + length(rest[1], rest[2])
  return {
    limb,
    front,
    side,
    x,
    z,
    frames,
    rest,
    inverse: frames.map(transform.inverse),
    reach,
    root: rest[0],
  }
})

// The offline game can solve new foot targets against the same joint centres.
export const legJoints = legs.map(({ limb, rest }) => ({ key: limb.key, rest }))

// The pelvis transfers load first. Use the two ends of one rigid trunk
// to derive yaw and pitch, so the shoulders, neck and hips share anchors.
function balance(phase: number) {
  const transfer = (p: number, duty: number) => ({
    side: -Math.cos(tau * (p - duty / 2)),
    rise: Math.cos(2 * tau * (p - duty / 2)),
  })
  const pelvis = transfer(phase, hind.duty)
  const shoulder = transfer(phase - lead, fore.duty)
  const sway = (pelvis.side + shoulder.side) / 2
  const pitch = 0.021 * (shoulder.rise - pelvis.rise)
  const yaw = 0.049 * (pelvis.side - shoulder.side)
  const roll = -0.042 * sway
  const rotation = quat.fromEuler('YXZ', [pitch, yaw, roll])
  const pivot: Vec3 = [0, 0.87, 0]
  const [x, y, z] = quat.rotateVector(rotation, pivot)
  const position: Vec3 = [
    0.026 * sway - x,
    0.87 - 0.017 + 0.0055 * (pelvis.rise + shoulder.rise) - y,
    -z,
  ]
  const matrix = transform.trs(position, rotation, [1, 1, 1])
  // Neck extension peaks just after fore contact. The poll follows a
  // little later, with less rotation to steady the gaze.
  const nod = (delay: number) => Math.cos(2 * tau * (phase - lead - delay))
  const neck = quat.fromEuler('XYZ', [
    0.068 * nod(0.067) - pitch,
    -0.55 * yaw,
    -0.56 * roll + 0.012 * shoulder.side,
  ])
  const head = quat.fromEuler('XYZ', [
    0.029 * nod(0.112) - 0.068 * nod(0.067),
    -0.27 * yaw,
    -0.35 * roll,
  ])
  return { position, rotation, matrix, neck, head }
}

/** Sample a walk in a frame tracking the calf along -Z. Subtract distance
 * from z to recover world coordinates, including fixed planted feet. */
export function strideAt(seconds: number) {
  const phase = time.loop(seconds / period, 1)
  const body = balance(phase)
  const feet = legs.map(({ limb, front, side, x, z, frames, inverse, reach, root }) => {
    const p = gait.phase(walk, limb, seconds)
    const u = time.clamp((p - limb.duty) / (1 - limb.duty), 0, 1)
    const { lift, roll, advance } = swing(front ? fore : hind, u)
    const ankle: Vec3 = [x, 0.078 + lift, z + stride * (p - limb.duty / 2) + advance]
    // The shoulder blade slides under the coat. Follow the ground-level
    // reach envelope, leaving room to flex under load. Lifting a hoof then
    // shortens the chain without pulling the shoulder up by the same amount.
    const [lateral, height, along] = transform.applyPoint(body.matrix, root)
    const dx = x - lateral,
      dz = ankle[2] - along
    const slack = front ? 0.004 : 0.014
    const top = 0.078 + Math.sqrt((reach - slack) ** 2 - dx * dx - dz * dz)
    const rise = top + (front ? 0.15 : 0.32) * (height - 0.855)
    const hip: Vec3 = [lateral, rise, along]
    const { rows, report } = solveRigidChain(
      frames,
      [0, 0, front ? -1 : 1],
      [x + dx, root[1] + ankle[1] - rise, z + dz],
      'reject',
    )
    const middle = rows[1].position
    const knee: Vec3 = [middle[0] + lateral - x, middle[1] + rise - root[1], middle[2] + along - z]
    const skin = (joint: number, at: Vec3, rotation: Quat) =>
      transform.compose(transform.trs(at, rotation, [1, 1, 1]), inverse[joint])
    const palette = [
      skin(2, ankle, quat.fromAxisAngle([1, 0, 0], roll)),
      skin(1, knee, rows[1].rotation),
      skin(0, hip, rows[0].rotation),
      body.matrix,
    ]
    return {
      key: limb.key,
      front,
      side,
      phase: p,
      duty: limb.duty,
      planted: p < limb.duty,
      hip,
      knee,
      ankle,
      residual: report.residual,
      palette,
    }
  })
  return { distance: (seconds * stride) / period, phase, body, feet }
}

type Stride = ReturnType<typeof strideAt>
// Below the knee retain the original two-joint weights. Across the belly
// fade the upper limb towards the trunk before reaching the symmetry planes.
const smooth = (t: number) => {
  const a = time.clamp(t, 0, 1)
  return a * a * (3 - 2 * a)
}
export const blendHeight = 0.9
function bend(mesh: Mesh, first: number, joined = false) {
  const { positions } = mesh
  const count = positions.length / 3
  const bone = new Uint8Array(count),
    weights = new Float32Array(count)
  const active: number[] = []
  for (let i = 0; i < count; i++) {
    const x = positions[3 * i],
      y = positions[3 * i + 1],
      z = positions[3 * i + 2]
    if (joined && y >= blendHeight) continue
    const leg = joined ? Number(x > 0) + 2 * Number(z > 0) : first + Number(i >= count / 2)
    const joint = !mesh.id.endsWith('_coat') || y < 0.25 ? 0 : y < (joined ? 0.5 : 0.59) ? 1 : 2
    bone[i] = 4 * leg + joint
    let w = 0
    if (mesh.id.endsWith('_coat')) {
      if (joint === 0) w = smooth((y - 0.084) / 0.097)
      else if (joint === 1) w = smooth((y - 0.32) / 0.155)
      else if (!joined) w = smooth((y - 0.635) / 0.235)
      else {
        const side = smooth(Math.abs(x) / 0.105),
          longitudinal = smooth(Math.abs(z) / 0.194)
        const inner = smooth((y - 0.5) / 0.093)
        w =
          1 - (1 - smooth((y - 0.605) / (blendHeight - 0.605))) * (1 - inner * (1 - side * longitudinal))
      }
    }
    weights[i] = w
    active.push(i)
  }
  return (palette: Mat4[], base: Mesh): Mesh => {
    const p = base.positions.slice(),
      n = base.normals.slice(),
      t = base.tangents?.slice()
    for (const i of active) {
      const k = bone[i],
        a = palette[k],
        b = palette[k + 1],
        w = weights[i]
      apply(p, 3 * i, a, b, w, true)
      apply(n, 3 * i, a, b, w, false)
      if (t) apply(t, 4 * i, a, b, w, false)
    }
    return { ...base, positions: p, normals: n, tangents: t, upload: 'immediate' }
  }
}

// Blend two neighbouring joint transforms in the packed xyz arrays.
function apply(v: Float32Array, i: number, a: Mat4, b: Mat4, w: number, point: boolean) {
  const x = v[i],
    y = v[i + 1],
    z = v[i + 2]
  for (let j = 0; j < 3; j++) {
    const left = a[j] * x + a[j + 4] * y + a[j + 8] * z + (point ? a[j + 12] : 0)
    const right = b[j] * x + b[j + 4] * y + b[j + 8] * z + (point ? b[j + 12] : 0)
    v[i + j] = left + (right - left) * w
  }
  if (!point && w > 0 && w < 1) {
    const k = 1 / Math.hypot(v[i], v[i + 1], v[i + 2])
    v[i] *= k
    v[i + 1] *= k
    v[i + 2] *= k
  }
}

export function bindStride(meshes: readonly Mesh[]) {
  const joined =
    meshes.some((m) => m.id === 'hindlegs_hoof') && !meshes.some((m) => m.id === 'forelegs_coat')
  const local = meshes.map((m) => joined && (m.id === 'barrel_coat' || m.id === 'limbs_down_coat'))
  const bindings = meshes.map((m, i) =>
    local[i]
      ? bend(m, 0, true)
      : m.id.startsWith('forelegs_')
        ? bend(m, 0)
        : m.id.startsWith('hindlegs_')
          ? bend(m, 2)
          : undefined,
  )
  return (pose: Stride, base: readonly Mesh[] = meshes): readonly Mesh[] => {
    const world = pose.feet.flatMap((foot) => foot.palette)
    // The shared skin already travels with the trunk instance. Hooves and
    // their clefts remain separate instances in the tracking frame.
    const inverse = joined ? transform.inverse(pose.body.matrix) : undefined
    const relative = inverse ? world.map((m) => transform.compose(inverse, m)) : world
    return base.map((m, i) => bindings[i]?.(local[i] ? relative : world, m) ?? m)
  }
}
