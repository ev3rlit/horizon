// Each realm uses metres in a right-handed frame. Its gate faces +Z.
// Moving the observer and projecting the remote camera use the same half-turn.
export const gate = { radius: 2.15, spring: 3.05, stone: 0.58, depth: 0.38 } as const
export const realmIds = ['orchard', 'lagoon'] as const
export type Realm = (typeof realmIds)[number]
export type Pose = { realm: Realm; x: number; z: number; yaw: number; pitch: number }
export const opposite = (id: Realm): Realm => (id === 'orchard' ? 'lagoon' : 'orchard')
export function spawn(realm: Realm = 'orchard'): Pose {
  return { realm, x: 0, z: 7.3, yaw: 0, pitch: 0.105 }
}
export function through(p: Pose): Pose {
  return { ...p, realm: opposite(p.realm), x: -p.x, z: -p.z, yaw: p.yaw + Math.PI }
}

const clearance = 0.21
function blocked(x: number, z: number) {
  const side = Math.abs(x)
  return (
    Math.abs(z) < gate.depth + clearance &&
    side > gate.radius - clearance &&
    side < gate.radius + gate.stone + clearance
  )
}

// The terrace ends before the scenery. Substeps are shorter than a jamb, so a
// long diagonal move cannot bypass a pillar. Slide along the unobstructed axis.
export function walk(from: Pose, right: number, forward: number) {
  let p = { ...from }
  const steps = Math.ceil(Math.hypot(right, forward) / 0.1)
  for (let i = 0; i < steps; i++) {
    const c = Math.cos(p.yaw),
      s = Math.sin(p.yaw)
    const x = Math.max(-7.8, Math.min(7.8, p.x + (right * c + forward * s) / steps))
    const z = Math.max(-12, Math.min(12, p.z + (right * s - forward * c) / steps))
    if (!blocked(x, p.z)) p.x = x
    if (blocked(p.x, z)) continue
    const crossed = p.z > 0 ? z <= 0 : z >= 0
    // Keep the eye off the exact plane, including an exact landing on the threshold.
    p.z = crossed && Math.abs(z) < 0.005 ? -Math.sign(p.z) * 0.005 : z
    if (crossed && Math.abs(p.x) <= gate.radius - clearance) p = through(p)
  }
  return p
}
