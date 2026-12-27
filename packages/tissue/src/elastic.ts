import { dynamics, type Particle } from '@everlight/dynamics'
import {
  add,
  cellVolume,
  cross,
  dot,
  mul,
  reject,
  sub,
  type Vector,
  type Vectors,
} from 'everlight-engine/geometry'
import type { Vec3 } from 'everlight-engine/spatial'
import type { Tissue } from './index.js'
function vec(x: Vector): Vec3 {
  return [x[0], x[1], x[2]]
}
function edges(p: Vectors) {
  return p.slice(1).map((q) => sub(q, p[0]))
}
function dual(e: Vectors, det: number) {
  return [0, 1, 2].map((i) => mul(cross(e[(i + 1) % 3], e[(i + 2) % 3]), 1 / det))
}
/** Evaluate compressible neo-Hookean tetrahedra. Modulus and bulk are shear and bulk moduli in pascals. */
export function internalForces(body: Tissue, positions: Vectors) {
  if (positions.length !== body.rest.length) reject('tissue.count')
  const forces = positions.map(() => [0, 0, 0]),
    masses = positions.map(() => 0)
  const { modulus: mu, bulk, density } = body.material
  let energy = 0
  for (const cell of body.cells) {
    const restVolume = cellVolume(cell, body.rest),
      volume = cellVolume(cell, positions)
    const jacobian = volume / restVolume
    const reference = edges(cell.map((i) => body.rest[i])),
      current = edges(cell.map((i) => positions[i]))
    const gradients = dual(reference, 6 * restVolume)
    const inverse = dual(current, 6 * volume)
    const F = [0, 1, 2].map((j) =>
      gradients.reduce((sum, row, k) => add(sum, mul(current[k], row[j])), [0, 0, 0]),
    )
    const I1 = F.reduce((s, column) => s + dot(column, column), 0),
      scale = jacobian ** (-2 / 3)
    const pressure = bulk * (jacobian - 1) * jacobian - (mu * scale * I1) / 3
    energy += restVolume * (mu * 0.5 * (scale * I1 - 3) + 0.5 * bulk * (jacobian - 1) ** 2)
    for (const i of cell) masses[i] += (density * restVolume) / 4
    for (let j = 0; j < 3; j++) {
      // F^-T times the reference shape gradient is the corresponding current gradient.
      const shear = F.reduce((s, column, k) => add(s, mul(column, gradients[j][k])), [0, 0, 0])
      const force = mul(add(mul(shear, mu * scale), mul(inverse[j], pressure)), -restVolume)
      forces[cell[j + 1]] = add(forces[cell[j + 1]], force)
      forces[cell[0]] = sub(forces[cell[0]], force)
    }
  }
  if (!Number.isFinite(energy) || masses.some((m) => !Number.isFinite(m) || m <= 0))
    reject('tissue.mass')
  return { energy, masses, forces: forces.map((f) => dynamics.force(vec(f))) }
}
/** Integrate one candidate state with lumped masses, fixed anchors and per-substep inversion checks. */
export function advance(
  body: Tissue,
  state: { positions: Vectors; velocities: Vectors },
  dt: number,
  substeps = 1,
  pins: readonly number[] = [],
) {
  if (!Number.isSafeInteger(substeps) || substeps < 1 || substeps > 4 || !Number.isFinite(dt) || dt <= 0)
    reject('motion.stepBudget')
  if (
    state.velocities.length !== body.rest.length ||
    pins.some((i) => !Number.isInteger(i) || !body.rest[i])
  )
    reject('tissue.state')
  let { positions, velocities } = state
  let stress = internalForces(body, positions)
  const fixed = new Set(pins)
  for (let s = 0; s < substeps; s++) {
    const points: Particle[] = positions.map((p, i) =>
      dynamics.integrate(
        {
          position: vec(p),
          velocity: fixed.has(i) ? [0, 0, 0] : vec(velocities[i]),
          inverseMass: fixed.has(i) ? 0 : 1 / stress.masses[i],
        },
        stress.forces[i].value,
        dt / substeps,
      ),
    )
    positions = points.map((p) => p.position)
    velocities = points.map((p) => p.velocity)
    stress = internalForces(body, positions)
  }
  return { positions, velocities, energy: stress.energy }
}
