import { contact, type Lock, type Platform } from '@everlight/contact'
import { gait, type Gait, type Limb } from '@everlight/locomotion'
import { transform, type Vec3 } from 'everlight-engine/spatial'

type Leg = { key: string; phase: Limb; rest: Vec3 }
type Sample = { position: Vec3; planted: boolean; roll: number; phase: number }
type Anchor = Sample & {
  lock?: Lock
  from: Vec3
  end: Vec3
  delay: number
  duration: number
  swingAt: number
}
const clamp = (v: number) => Math.max(0, Math.min(1, v))
const smooth = (v: number) => v * v * (3 - 2 * v)
const board = (distance: number): Platform => ({
  id: 'belt',
  generation: 1,
  world: transform.translation([-distance, 0, 0]),
})
export const floorAt = (x: number, terrain: number) =>
  terrain === 2 ? (x >= 0.3 ? 0.12 : 0) : terrain === 1 ? 0.15 * clamp((x + 0.5) / 1.2) : 0

// A finite paw rolls onto a ledge before its centre crosses the upper edge.
// The angular correction is zero on either flat and constant on the ramp.
function sole(x: number, z: number, terrain: number, origin: number) {
  const worldX = origin + x
  if (terrain === 2) {
    const u = clamp((worldX - 0.16) / 0.14)
    return { position: [x, 0.12 * smooth(u), z] as Vec3, roll: 0.35 * Math.sin(u * Math.PI) }
  }
  return {
    position: [x, floorAt(worldX, terrain), z] as Vec3,
    roll: Math.atan2(floorAt(worldX + 0.08, terrain) - floorAt(worldX - 0.08, terrain), 0.16),
  }
}

/** Resolve foot positions using one moving contact frame shared by all limbs.
 * Changing pace never changes the local coordinate of a weight-bearing paw. */
export function createBelt() {
  let anchors = new Map<string, Anchor>()
  let distance = 0,
    cycles = 0,
    settling = 0,
    fading = 0,
    travel = false,
    completed = true
  function reset() {
    anchors.clear()
    distance = cycles = settling = fading = 0
    travel = false
    completed = true
  }
  function remap(pairs: readonly { source: string; target: string }[]) {
    const next = new Map<string, Anchor>()
    for (const { source, target } of pairs) {
      const state = anchors.get(source)
      if (state) next.set(target, state)
    }
    anchors = next
  }
  function stop() {
    // Finish airborne feet before any other foot is allowed to reposition.
    // Matching gait phases settle as a group so left/right balance is retained.
    const held = [...anchors.values()].filter((f) => f.planted)
    const phases = [...new Set(held.map((f) => f.phase))].sort((a, b) => b - a)
    for (const f of anchors.values()) {
      f.delay = f.planted ? 0.18 + 0.15 * phases.indexOf(f.phase) : 0
      f.duration = f.planted ? 0.145 : 0.17
      f.from = f.position
      f.swingAt = f.roll
    }
    settling = 0
  }
  function update(
    limbs: Leg[],
    base: Gait,
    length: number,
    speed: number,
    terrain: number,
    dt: number,
    origin: number,
  ) {
    const active = speed !== 0
    const stride = 0.47 * length * (0.52 + 0.48 * clamp(Math.abs(speed) / 0.55))
    const before = distance
    distance += dt * speed
    cycles += gait.frequency(Math.abs(speed), stride) * dt
    const belt = board(distance)
    if (travel && !active) stop()
    travel = active
    if (active) completed = false
    else settling += dt
    fading += Math.max(-dt * 3.2, Math.min(dt * 3.2, (active ? 1 : 0) - fading))
    const steps = new Map<string, Sample>()
    const finishing = !active && !completed
    if (finishing) completed = true
    if (active || finishing)
      for (const limb of limbs) {
        const phase = gait.phase(base, limb.phase, cycles)
        const duty = limb.phase.duty
        const [home, , z] = limb.rest
        const neutral = sole(home, z, terrain, origin)
        const foot = anchors.get(limb.key) ?? {
          ...neutral,
          phase,
          planted: true,
          lock: contact.lock(board(before), neutral.position),
          from: neutral.position,
          end: neutral.position,
          delay: 0,
          duration: 0,
          swingAt: 0,
        }
        if (active && phase < duty) {
          // First sample in stance may be partway through this tick.
          if (!foot.lock)
            foot.lock = contact.lock(belt, [foot.end[0] - Math.sign(speed) * phase * stride, 0, z])
          const x = contact.project(belt, foot.lock)[0]
          Object.assign(foot, sole(x, z, terrain, origin), { planted: true })
        } else if (active) {
          if (foot.planted || !anchors.has(limb.key)) {
            foot.from = foot.position
            foot.swingAt = Math.max(duty, phase - dt * gait.frequency(Math.abs(speed), stride))
            foot.lock = undefined
            foot.end = sole(home + Math.sign(speed) * stride * duty * 0.5, z, terrain, origin).position
          }
          const u = clamp((phase - foot.swingAt) / (1 - foot.swingAt))
          const clearance = 0.08 + 0.077 * clamp(Math.abs(speed) / 0.55)
          const p = gait.footTrajectory(foot.from, foot.end, clearance, u)
          const under = sole(p[0], z, terrain, origin)
          foot.position = [p[0], Math.max(p[1], under.position[1]), z]
          foot.roll = 0.29 * Math.sin(u * Math.PI) + under.roll
          foot.planted = false
        } else if (settling > foot.delay) {
          const u = clamp((settling - foot.delay) / foot.duration)
          const lift = foot.delay > 0 ? 0.055 : 0
          const p = gait.footTrajectory(foot.from, neutral.position, lift, u)
          const under = sole(p[0], z, terrain, origin)
          foot.position = [p[0], Math.max(p[1], under.position[1]), z]
          foot.roll = under.roll + foot.swingAt * (1 - u)
          foot.end = neutral.position
          foot.planted = u >= 1
          foot.lock = foot.planted ? contact.lock(belt, foot.position) : undefined
        }
        if (finishing && (settling < foot.delay + foot.duration || !foot.planted)) completed = false
        foot.phase = phase
        anchors.set(limb.key, foot)
        steps.set(limb.key, foot)
      }
    if (completed) anchors.clear()
    return { distance, cycles, steps, fading, active: !completed, stopping: !active && !completed }
  }
  return { update, reset, remap }
}
