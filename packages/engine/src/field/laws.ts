import { z } from 'zod'
import { compile } from '../operation/compile.js'
import type { Declaration } from '../operation/normal.js'
import { attempt, EngineFault, issue, type Result } from '../result.js'
import type { Vec3 } from '../spatial/index.js'
import { Vector3 } from '../spatial/math.js'
import type { Contact } from '../domains/physics.js'

function invalid(code: string, ...path: (string | number)[]): never {
  throw new EngineFault(issue('field.' + code, { kind: 'rejection', path }))
}
const finite = Number.isFinite
function vector(v: Vec3): Vector3 {
  if (v.length !== 3 || !v.every(finite)) invalid('schema', 'vector')
  return new Vector3(...v)
}
function values(v: Vector3): Vec3 {
  const result = v.toArray()
  if (!result.every(finite)) invalid('balance', 'vector')
  return result
}
function balanced(a: number, b: number, path: string) {
  if (!finite(a) || !finite(b) || Math.abs(a - b) > 1e-9 * Math.max(1, Math.abs(a)))
    invalid('balance', path)
}

/** Convert a closed force window or an already integrated contact to linear and
 * angular impulses about a common origin. */
export function impact(
  contact: Pick<Contact, 'normal' | 'point'>,
  load: Readonly<{ unit: 'N'; value: number; durationUs: number } | { unit: 'N*s'; value: number }>,
  originM: Vec3 = [0, 0, 0],
): Result<Readonly<{ impulseNs: number; linearNs: Vec3; angularNms: Vec3 }>> {
  return attempt(
    () => {
      const direction = vector(contact.normal)
      if (Math.abs(direction.length() - 1) > 1e-12) invalid('support', 'normal')
      if (!(load.value >= 0) || !finite(load.value)) invalid('schema', 'value')
      if (load.unit === 'N') {
        if (!Number.isSafeInteger(load.durationUs) || load.durationUs <= 0)
          invalid('schema', 'durationUs')
      } else if (load.unit !== 'N*s') invalid('unit', 'unit')
      const impulseNs = load.unit === 'N' ? load.value * (load.durationUs / 1e6) : load.value
      const linear = direction.multiplyScalar(impulseNs)
      return {
        impulseNs,
        linearNs: values(linear),
        angularNms: values(vector(contact.point).sub(vector(originM)).cross(linear)),
      }
    },
    'runtime',
    'field.schema',
  )
}

export type MassPoint = Readonly<{ massKg: number; velocityMps: Vec3 }>
/** Exchange a prescribed centre impulse within a pair, retaining any loss of
 * kinetic energy as internal energy. An undeclared source of work is rejected. */
export function collide(
  a: MassPoint,
  b: MassPoint,
  impulseToBNs: Vec3,
): Result<{
  a: MassPoint
  b: MassPoint
  kineticJ: number
  internalGainJ: number
}> {
  return attempt(
    () => {
      const j = vector(impulseToBNs)
      const va = vector(a.velocityMps),
        vb = vector(b.velocityMps)
      if (![a.massKg, b.massKg].every((m) => finite(m) && m > 0)) invalid('balance', 'massKg')
      const kinetic = () => (a.massKg * va.lengthSq() + b.massKg * vb.lengthSq()) / 2
      const momentum = () => va.clone().multiplyScalar(a.massKg).addScaledVector(vb, b.massKg)
      const start = kinetic(),
        before = momentum()
      va.addScaledVector(j, -1 / a.massKg)
      vb.addScaledVector(j, 1 / b.massKg)
      const kineticJ = kinetic(),
        internalGainJ = start - kineticJ
      if (internalGainJ < 0) invalid('balance', 'workJ')
      balanced(start, kineticJ + internalGainJ, 'energyJ')
      const after = values(momentum())
      values(before).forEach((v, i) => balanced(v, after[i], 'momentum'))
      return {
        a: { massKg: a.massKg, velocityMps: values(va) },
        b: { massKg: b.massKg, velocityMps: values(vb) },
        kineticJ,
        internalGainJ,
      }
    },
    'runtime',
    'field.schema',
  )
}

export type ParticleShare = MassPoint &
  Readonly<{
    id: string
    positionM: Vec3
    weights: readonly { cell: number; weight: number }[]
  }>
export type ParticleMoment = Readonly<{
  massKg: number
  momentumNs: Vec3
  kineticJ: number
  positionMomentKgM: Vec3
  angularNms: Vec3
}>
/** Deposit moments, including unresolved kinetic energy, without reconstructing
 * identities or velocities from the grid. Retain the original rows for history. */
export function particleGrid(
  centersM: readonly Vec3[],
  points: readonly ParticleShare[],
): Result<readonly ParticleMoment[]> {
  return attempt(
    () => {
      const cells = centersM.map((p) => ({
        p: vector(p),
        mass: 0,
        momentum: new Vector3(),
        energy: 0,
        position: new Vector3(),
        angular: new Vector3(),
      }))
      const seen = new Set<string>()
      for (const [index, particle] of points.entries()) {
        if (!particle.id || seen.has(particle.id)) invalid('overlap', 'points', index)
        seen.add(particle.id)
        const { massKg } = particle
        if (!(massKg > 0) || !finite(massKg)) invalid('balance', 'points', index)
        const position = vector(particle.positionM)
        const velocity = vector(particle.velocityMps)
        const first = new Vector3()
        let sum = 0
        for (const { cell, weight } of particle.weights) {
          if (!Number.isSafeInteger(cell) || !cells[cell] || weight < 0 || !finite(weight))
            invalid('support', 'points', index, 'weights')
          const c = cells[cell],
            m = weight * massKg
          sum += weight
          first.addScaledVector(c.p, weight)
          c.mass += m
          c.momentum.addScaledVector(velocity, m)
          c.energy += (m * velocity.lengthSq()) / 2
          c.position.addScaledVector(position, m)
          c.angular.addScaledVector(position.clone().cross(velocity), m)
        }
        balanced(1, sum, 'weight')
        values(first).forEach((v, i) => balanced(particle.positionM[i], v, 'positionM'))
      }
      return cells.map((c) => {
        if (!finite(c.mass) || !finite(c.energy)) invalid('balance', 'particle')
        return {
          massKg: c.mass,
          momentumNs: values(c.momentum),
          kineticJ: c.energy,
          positionMomentKgM: values(c.position),
          angularNms: values(c.angular),
        }
      })
    },
    'runtime',
    'field.schema',
  )
}

export type WaterColumn = Readonly<{
  temperatureK: number
  liquidKg: number
  vaporKg: number
  cloudKg: number
}>
export type PhaseLaw = Readonly<{
  areaM2: number
  absorptance: number
  thresholdK: number
  heatCapacityJPerK: number
  latentJPerKg: number
  vaporLimitKg: number
  depthPerKg: number
}>
export type PhaseChange = Readonly<{
  next: WaterColumn
  incidentJ: number
  absorbedJ: number
  sensibleJ: number
  latentChangeJ: number
  returnedJ: number
  residualJ: number
  evaporatedKg: number
  condensedKg: number
  drainedKg: number
  transmittance: number
  nextTransmittance: number
}>

/** Integrate a closed time window of irradiance. The newly condensed cloud first
 * affects the next window. Returned heat is credited to the external reservoir. */
export function phaseChange(
  column: WaterColumn,
  law: PhaseLaw,
  light: Readonly<{ unit: 'W/m^2'; value: number; seconds: number; drainKg?: number }>,
): Result<PhaseChange> {
  return attempt(
    () => {
      if (light.unit !== 'W/m^2') invalid('unit', 'light', 'unit')
      const { temperatureK, liquidKg, vaporKg, cloudKg } = column
      const {
        areaM2,
        absorptance,
        thresholdK,
        heatCapacityJPerK,
        latentJPerKg,
        vaporLimitKg,
        depthPerKg,
      } = law
      const drainedKg = light.drainKg ?? 0
      if (
        ![
          temperatureK,
          liquidKg,
          vaporKg,
          cloudKg,
          absorptance,
          thresholdK,
          vaporLimitKg,
          depthPerKg,
          light.value,
          drainedKg,
        ].every((x) => finite(x) && x >= 0) ||
        ![areaM2, heatCapacityJPerK, latentJPerKg, light.seconds].every((x) => finite(x) && x > 0) ||
        absorptance > 1 ||
        drainedKg > liquidKg
      )
        invalid('schema', 'phase')
      const transmittance = Math.exp(-depthPerKg * cloudKg)
      const incidentJ = light.value * areaM2 * light.seconds * transmittance
      const absorbedJ = incidentJ * absorptance
      const sensibleJ = Math.min(absorbedJ, Math.max(0, thresholdK - temperatureK) * heatCapacityJPerK)
      const liquid = liquidKg - drainedKg
      const availableJ = absorbedJ - sensibleJ
      const evaporatedKg = Math.min(liquid, availableJ / latentJPerKg)
      const residualJ = evaporatedKg === liquid ? availableJ - evaporatedKg * latentJPerKg : 0
      const vapor = vaporKg + evaporatedKg
      const condensedKg = Math.max(0, vapor - vaporLimitKg)
      const returnedJ = condensedKg * latentJPerKg
      const latentChangeJ = (evaporatedKg - condensedKg) * latentJPerKg
      const next = {
        temperatureK: temperatureK + sensibleJ / heatCapacityJPerK,
        liquidKg: liquid - evaporatedKg,
        vaporKg: Math.min(vapor, vaporLimitKg),
        cloudKg: cloudKg + condensedKg,
      }
      balanced(
        liquidKg + vaporKg + cloudKg,
        next.liquidKg + next.vaporKg + next.cloudKg + drainedKg,
        'waterKg',
      )
      balanced(absorbedJ, sensibleJ + latentChangeJ + returnedJ + residualJ, 'energyJ')
      if (!finite(next.temperatureK) || residualJ < 0) invalid('balance', 'heat')
      return {
        next,
        incidentJ,
        absorbedJ,
        sensibleJ,
        latentChangeJ,
        returnedJ,
        residualJ,
        evaporatedKg,
        condensedKg,
        drainedKg,
        transmittance,
        nextTransmittance: Math.exp(-depthPerKg * next.cloudKg),
      }
    },
    'runtime',
    'field.schema',
  )
}

/** Resolve one dimensionless fixed point declared with operation.inputs({ x }).
 * Intermediate iterates are private to the caller's pending change. */
export function fixedPoint(
  rule: Declaration<number>,
  initial: number,
): Result<{ value: number; evaluations: number; residual: number }> {
  return attempt(
    () => {
      if (!finite(initial)) invalid('schema', 'initial')
      const linked = compile(rule, { inputs: { x: z.number() } })
      if (!linked.ok) throw new EngineFault(linked.error)
      let x = initial
      const session = linked.value.open({ inputs: { x: () => x } })
      if (!session.ok) throw new EngineFault(session.error)
      try {
        for (let evaluations = 1; evaluations <= 32; evaluations++) {
          if (evaluations > 1) {
            const result = session.value.refresh()
            if (!result.ok) throw new EngineFault(result.error)
          }
          const next = session.value.read()
          if (!finite(next)) invalid('convergence', 'iterate')
          const residual = Math.abs(next - x)
          if (residual <= 1e-8) return { value: x, evaluations, residual }
          x = next
        }
        throw new EngineFault(
          issue('field.convergence', { kind: 'rejection', context: { evaluations: 32 } }),
        )
      } finally {
        session.value.dispose()
      }
    },
    'runtime',
    'field.schema',
  )
}
