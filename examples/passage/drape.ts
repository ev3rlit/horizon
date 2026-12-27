/** Equipment follows the same body in every shot. Extra joints articulate the
 * free scarf end, coat vents and gloves. Seeks do not depend on a previous frame. */
import { pose } from '@everlight/pose'
import { transform, quat, type Mat4, type Vec3 } from 'everlight-engine/spatial'
import { handContact, names, rest, rig, sides, type sampleTraveller } from './traveller'
import { clamp } from './terrain'

export const links = 14
export const scarf: Vec3 = [-0.119, 1.52, 0.109]
export const span = 0.068
const restMatrices = pose.forward(pose.rest(rig)).globals
const unit: Vec3 = [1, 1, 1]
const turn = (x: number, y = 0, z = 0) => quat.fromEuler('YXZ', [x, y, z])
const smooth = (x: number) => {
  const a = clamp(x, 0, 1)
  return a * a * (3 - 2 * a)
}
const { compose, trs, translation, applyPoint } = transform

function patterns() {
  const joints: Record<string, Mat4> = { ...restMatrices, collar: restMatrices.chest }
  for (let i = 0; i <= links; i++)
    joints['scarf' + i] = translation([scarf[0] - span * i, scarf[1], scarf[2]])
  for (const s of sides) {
    const k = names(s)
    const [x, y] = rest[k.hand]
    joints[k.hand + 'Palm'] = translation(rest[k.hand])
    joints[k.hand + 'Knuckle'] = translation([x, y - 0.052, 0])
    joints[k.hand + 'Tip'] = translation([x, y - 0.087, 0])
    joints[k.thigh + 'Tail'] = translation([x * 0.5, 0.94, 0])
  }
  return joints
}
export const bind = patterns()
export type Fitting = Readonly<{ seat: number; speed: number; walk: number; time: number; side: number }>
export function drape(
  { globals, frame, dismount }: ReturnType<typeof sampleTraveller>,
  motion: Fitting,
) {
  const { seat, time, walk, speed, side } = motion
  const joints: Record<string, Mat4> = { ...globals }
  const run = smooth((walk - 1.7) / 3.3),
    ride = smooth((seat - 0.14) / 0.65),
    air = smooth(speed / 23) * ride
  // Blend waves, not their clocks. Multiplying elapsed time by changing
  // velocity would make the scarf jump on acceleration after a long play.
  const wave = (angle: number, harmonic = 1) => {
    const t = time * harmonic
    const breeze = Math.sin(angle - 3.2 * t)
    const stride = breeze + (Math.sin(angle - 4.85 * t) - breeze) * run
    return stride + (Math.sin(angle - 10.2 * t) - stride) * air
  }
  const sweep = Math.atan(0.14 + 0.31 * walk) + 1.39 * air
  // Raise the collar with the nape when the rider cranes forward.
  joints.collar = compose(globals.chest, translation([0, 0.054 * ride, -0.02 * ride]))
  let at = applyPoint(joints.collar, [scarf[0], scarf[1] - rest.chest[1], scarf[2]])
  const basis = quat.fromMatrix(frame)
  // The first links leave the collar sideways, clearing the bedroll even at speed.
  for (let i = 0; i <= links; i++) {
    const u = i / links,
      tail = smooth(i / 4)
    const yaw =
      0.105 + (sweep - 0.105) * tail + u * (0.145 * wave(7 * u) + 0.13 * wave(12 * u + Math.PI / 2, 1.4))
    const fall = tail * (-0.23 + 0.14 * run + 0.25 * air) + 0.14 * (1 - tail)
    const dip = fall + (0.07 + 0.43 * u) * wave(u * (8 + 6 * air)) + u * 0.23 * wave(14 * u, 1.47)
    const twist = 0.35 * Math.sin(6 * u - time * 2.4) + u * 0.39 * wave(11 * u)
    const q = quat.multiply(basis, turn(twist, yaw, -dip))
    const m = trs(at, q, unit)
    joints['scarf' + i] = m
    at = applyPoint(m, [-span * (1 + 0.36 * air), 0, 0])
  }
  for (const s of sides) {
    const k = names(s),
      hand = k.hand
    const grip = smooth((handContact(seat, side === s, dismount) - 0.34) / 0.66)
    const fist = grip + (1 - grip) * run * 0.68
    // The palm turns down as it reaches the bar. The last two phalanges
    // wrap below the handle and reopen on the reverse journey.
    const palm = compose(globals[hand], transform.rotation(turn(0, -s * 1.37 * (1 - grip))))
    joints[hand + 'Palm'] = palm
    const knuckle = compose(palm, trs([0, -0.052, 0], turn(-0.24 - 1.03 * fist), unit))
    joints[hand + 'Knuckle'] = knuckle
    joints[hand + 'Tip'] = compose(knuckle, trs([0, -0.035, 0], turn(-0.29 - 1.22 * fist), unit))
    const trail = transform.relative(globals.pelvis, globals[k.thigh])
    const following = Math.min(0, Math.atan2(trail[6], trail[5]))
    const vent =
      -0.075 -
      0.093 * smooth(walk / 2) -
      0.11 * run -
      0.71 * ride +
      0.053 * Math.sin(time * 3.15 + s) +
      0.76 * following * (1 - ride)
    joints[k.thigh + 'Tail'] = compose(
      globals.pelvis,
      trs([s * 0.101, 0, 0], turn(vent, s * 0.03, -s * 0.009), unit),
    )
  }
  return joints
}
