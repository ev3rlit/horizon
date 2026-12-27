import { skeleton } from '@everlight/articulation'
import { contact, type Ground, type Platform } from '@everlight/contact'
import { kinematics } from '@everlight/kinematics'
import { gait } from '@everlight/locomotion'
import { pose } from '@everlight/pose'
import { retarget } from '@everlight/retarget'
import { createBelt, floorAt } from './creature-gait'
import { solveRigidChain } from 'everlight-engine/solver'
import { transform, type Vec3 } from 'everlight-engine/spatial'

export interface AnimalInput {
  legs?: number
  length?: number
  tail?: number
  speed?: number
  crouch?: number
  lean?: number
  wind?: number
  muscle?: number
  slide?: number
  support?: number
  spare?: number
  drop?: number
  terrain?: number
  spine?: number
  plates?: boolean
  travelX?: number
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const limit = (n: number, a = 0, b = 1) => Math.min(b, Math.max(a, n))
const ease = (n: number) => limit(n) ** 2 * (3 - 2 * limit(n))
const zero: Vec3 = [0, 0, 0]
const platform = (id: string, p: Vec3): Platform => ({
  id,
  generation: 1,
  world: transform.translation(p),
})
export const pawOrigin: Vec3 = [0.49, 0, 0.23]
const movingLock = contact.lock(platform('slider', pawOrigin), pawOrigin)
const spareLock = contact.lock(platform('spare', zero), zero)
const phaseOffsets: Record<number, number[]> = {
  2: [0, 0.5],
  4: [0, 0.5, 0.75, 0.25],
  6: [0, 0.5, 0.5, 0, 0, 0.5],
  8: [0, 0.5, 0.25, 0.75, 0.5, 0, 0.75, 0.25],
}
export { floorAt }
/** Compile one skeleton and gait from the same roles, then reuse rigid chain frames every tick. */
function anatomy(legs: number, length: number, tail: number, spine: number) {
  if (
    !phaseOffsets[legs] ||
    !Number.isInteger(tail) ||
    tail < 0 ||
    tail > 12 ||
    !(length >= 0.8 && length <= 1.25 && spine >= 0.8 && spine <= 1.2)
  )
    throw RangeError('creature.anatomy')
  const duty = legs === 2 ? 0.56 : legs === 6 ? 0.59 : 0.68
  const limbs = phaseOffsets[legs].map((offset, i) => {
    const side = i % 2 === 0 ? 1 : -1
    const fraction = legs === 2 ? 0.5 : Math.floor(i / 2) / (legs / 2 - 1)
    const x = (0.43 - 0.86 * fraction) * spine
    const key = (side === 1 ? 'L' : 'R') + (i >> 1)
    const sign = fraction < 0.5 ? -1 : 1
    const rest: Vec3 = [x + (0.06 - 0.12 * fraction), 0, side * 0.23]
    // Intermediate pairs fold laterally so their knees cannot scissor through
    // the sagittal fore/hind chains on short-spined bodies.
    const mid = legs > 4 && fraction > 0 && fraction < 1
    const chain = kinematics.twoBone(
      [key, key + 'K', key + 'A'],
      [mid ? -0.26 * sign : sign, 0, side * (mid ? 1 : 0.22)],
    )
    return { side, x, key, rest, chain, sign, phase: gait.limb(key, offset, duty) }
  })
  const joints = [
    skeleton.joint('spine', null),
    ...limbs.flatMap((l) => [
      skeleton.joint(l.key, 'spine', { translation: [l.x, 0, l.side * 0.155] }),
      skeleton.joint(l.key + 'K', l.key, { translation: [0, -0.378 * length, 0] }),
      skeleton.joint(l.key + 'A', l.key + 'K', { translation: [0, -0.407 * length, 0] }),
    ]),
    ...Array.from({ length: tail }, (_, i) =>
      skeleton.joint('tail' + i, i ? 'tail' + (i - 1) : 'spine', {
        translation: [i ? -0.78 / tail : -0.5, 0, 0],
      }),
    ),
  ]
  const model = skeleton.socket(
    'spine',
    { translation: [0, 0.245, 0] },
    skeleton.define('creature', joints),
  )
  const restPose = pose.forward(pose.rest(model))
  const base = gait.define(
    1,
    limbs.map((l) => l.phase),
  )
  return {
    model,
    base,
    limbs: limbs.map((l) => {
      const hip = transform.applyPoint(pose.at(l.key, restPose), zero)
      const frames = l.chain.keys.map((k) =>
        transform.translation(sub(transform.applyPoint(pose.at(k, restPose), zero), hip)),
      )
      return { ...l, hip, frames }
    }),
  }
}

export function createStride() {
  let recipe = anatomy(4, 1, 7, 1),
    signature = '4/1/7/1',
    revision = 1
  const belt = createBelt()
  let time = 0,
    tick = 0,
    release = -1,
    plant = 0,
    braking = 0
  let front: Vec3 = pawOrigin,
    from: Vec3 = front,
    destination = 'slider',
    progress = 1
  let retreatFrom = 0,
    retreat = 0,
    reach = 0,
    prevLean = 0
  function reset() {
    belt.reset()
    time = tick = plant = braking = prevLean = retreatFrom = retreat = 0
    release = -1
    destination = 'slider'
    front = from = recipe.limbs[0].rest
    progress = 1
    reach = 0
  }
  function update(v: AnimalInput, dt: number) {
    const {
      legs = 4,
      length = 1,
      tail = 7,
      spine = 1,
      slide = 0,
      support = 1,
      spare = 0.54,
      drop = 0,
      lean = 0,
      crouch = 0,
      terrain = 0,
      speed = 0,
      travelX = 0,
    } = v
    const id = [legs, length, tail, spine].join('/')
    if (signature !== id) {
      // Validate the entire replacement before releasing any previous locks.
      const next = anatomy(legs, length, tail, spine)
      // Preserve contact timing across compatible changes. A new limb count
      // instead seeds a complete new gait, with no inherited index-based locks.
      const compatible = next.limbs.length === recipe.limbs.length
      if (compatible) {
        const mapping = retarget.map(
          recipe.model,
          next.model,
          Object.fromEntries(recipe.limbs.map((l) => [l.key, l.key])),
        )
        belt.remap(mapping.pairs)
      }
      recipe = next
      revision++
      signature = id
      if (!compatible) reset()
    }
    if (dt > 0) tick++
    time += dt
    const walkState = belt.update(recipe.limbs, recipe.base, length, speed, terrain, dt, travelX)
    const { fading: walk, cycles, distance: offset, active: walking } = walkState
    const moving = platform('slider', [recipe.limbs[0].rest[0] + slide, -drop, 0.23])
    const projected = contact.project(moving, movingLock)
    const boundary = 0.315 * length
    const supportReach = Math.hypot(spare - recipe.limbs[0].x, 0.49)
    const margin = 0.57 * length - supportReach
    const available = !!support && margin >= 0
    const candidate: Vec3 = [spare, 0.065, 0.645]
    const spareDeck = platform('spare', candidate)
    const wanted =
      slide < boundary - (destination === 'slider' ? 0 : 0.045) ? 'slider' : available ? 'spare' : 'back'
    const target: Vec3 =
      wanted === 'slider'
        ? projected
        : wanted === 'spare'
          ? contact.project(spareDeck, spareLock)
          : [recipe.limbs[0].rest[0] - 0.293, 0, legs === 8 ? 0.35 : 0.23]
    if (wanted !== destination) {
      from = front
      retreatFrom = retreat
      destination = wanted
      release = tick
      plant = 0
      progress = 0
    }
    const previous = progress
    progress = limit(progress + dt / 0.55)
    if (progress === 1 && previous < 1) plant = tick
    const swing = limit((progress - 0.19) / 0.81)
    front = progress === 1 ? target : gait.footTrajectory(from, target, 0.196, swing)
    const flight = Math.sin(Math.PI * progress)
    const recoil = Math.sin(Math.PI * limit((progress - 0.8) / 0.2))
    retreat = retreatFrom + ((destination === 'back' ? 1 : 0) - retreatFrom) * ease(progress)
    if (Math.abs(lean) > 0.72 && Math.abs(prevLean) <= 0.72) braking = 0.52
    prevLean = lean
    braking = Math.max(0, braking - dt)
    const shift = limit(slide / boundary)
    const load = destination === 'slider' ? shift : 1 - ease(progress)
    // For two feet the pelvis travels toward the sole in stance. Larger
    // sets alternate support groups with much less lateral displacement.
    const lateral = legs === 2 ? 0.103 : 0.023
    const z = -0.078 * flight + lateral * Math.sin(cycles * Math.PI * 2) * walk
    const x = 0.056 * load - 0.15 * retreat + 0.092 * lean
    const y =
      0.12 +
      0.68 * length -
      0.065 * load -
      0.036 * flight -
      0.042 * recoil -
      0.22 * crouch +
      0.008 * Math.sin(2.5 * time) +
      0.022 * Math.cos(cycles * 4 * Math.PI) * walk
    const tilt = -0.12 * load - 0.18 * lean + 0.035 * walk * Math.cos(cycles * 2 * Math.PI)
    const movingGround = terrain !== 0
    const groundLevel = movingGround
      ? (floorAt(travelX + 0.47, terrain) + floorAt(travelX - 0.47, terrain)) * 0.5
      : 0
    const trunk: Vec3 = [x, y + groundLevel, z]
    reach = 0
    const goals = recipe.limbs.map((limb, i) => {
      const stride = walkState.steps.get(limb.key)
      const phase = stride?.phase ?? gait.phase(recipe.base, limb.phase, cycles)
      const lead = braking > 0 && i === 0 ? Math.sin((Math.PI * braking) / 0.52) : 0
      const anchor = stride?.position ?? (i === 0 ? front : limb.rest)
      const px = anchor[0] + lead * 0.13
      const py = anchor[1] + (stride ? 0 : floorAt(px + travelX, terrain)) + lead * 0.092
      const desired: Vec3 = [px, py, anchor[2]]
      const planted = (stride?.planted ?? (i !== 0 || swing === 1)) && !lead
      const relative: Vec3 = [limb.hip[0] * Math.cos(tilt), limb.hip[0] * Math.sin(tilt), limb.hip[2]]
      const ankleGoal = add(desired, [-0.036, 0.098, 0])
      return {
        limb,
        relative,
        ankleGoal,
        phase,
        planted,
        roll: stride?.roll ?? 0,
      }
    })
    // The torso is shared by every chain. Lower it to the tightest reach
    // boundary; never enlarge a segment to fabricate contact.
    const headroom = goals.map(({ relative, ankleGoal }) => {
      const dx = trunk[0] + relative[0] - ankleGoal[0],
        dz = trunk[2] + relative[2] - ankleGoal[2]
      return (
        ankleGoal[1] - relative[1] + Math.sqrt(Math.max(0, (length * 0.775) ** 2 - dx * dx - dz * dz))
      )
    })
    const body: Vec3 = [trunk[0], Math.min(trunk[1], ...headroom), trunk[2]]
    const feet = goals.map(({ limb, relative, ankleGoal, phase, planted, roll }) => {
      const hip = add(body, relative)
      const solved = solveRigidChain(limb.frames, limb.chain.pole, sub(ankleGoal, hip), 'clamp')
      const knee = add(hip, solved.rows[1].position)
      const ankle = add(hip, solved.rows[2].position)
      const paw = add(ankle, [0.036, -0.098, 0])
      reach = Math.max(solved.report.residual, reach)
      return {
        hip,
        knee,
        ankle,
        paw,
        planted,
        key: limb.key,
        side: limb.side,
        sign: limb.sign,
        phase,
        roll,
      }
    })
    const feetDown = feet.filter((f) => f.planted).map((f) => [f.paw[0], f.paw[2]] as Ground)
    const polygon = feetDown.length ? contact.supportPolygon(feetDown, true) : []
    const slip =
      destination === 'slider' && progress === 1 && !walking && !braking
        ? contact.slip(moving, movingLock, feet[0].paw)
        : undefined
    return {
      trunk: body,
      tilt,
      feet,
      polygon,
      signature,
      revision,
      legCount: legs,
      tail,
      spine,
      time,
      cycles,
      roll: flight * 0.14,
      step: walk,
      walking,
      stopping: walkState.stopping,
      candidate,
      margin,
      support: !!support,
      plates: !!v.plates,
      local:
        destination === 'slider'
          ? movingLock.local
          : destination === 'spare'
            ? spareLock.local
            : undefined,
      spareSlip:
        destination === 'spare' && progress === 1 && !walking
          ? contact.slip(spareDeck, spareLock, feet[0].paw)
          : undefined,
      boundary,
      offset,
      release,
      plant,
      destination,
      progress,
      slip,
      reach,
      target,
      available,
      joints: recipe.model.keys.length,
    }
  }
  return { reset, update }
}
export type AnimalFrame = ReturnType<ReturnType<typeof createStride>['update']>
