import { attempt, EngineFault, issue, type Result } from '../result.js'
import { type TransferRule, type TransferState } from './transfer.js'
import { upwind } from './transport.js'
import type { Particle } from '../vfx/frame.js'
import type { Vec3 } from '../spatial/index.js'
import { define, derive, at, type Domain } from './meaning.js'
import { multiply } from '../operation/math.js'

function invalid(code: string, ...path: (number | string)[]): never {
  throw new EngineFault(issue('field.' + code, { kind: 'rejection', path }))
}
const finite = Number.isFinite
export type SandLaw = Readonly<{ minimumImpulseNs: number; liftKg: number; cellSideM: number }>

/** Bind the versioned lift, transport and settle laws to a material. Mass is
 * always debited and credited by the common transfer owner, never by rendering. */
export function sandRule(law: SandLaw): TransferRule {
  const { minimumImpulseNs, liftKg, cellSideM } = law
  return (event, available, decl) => {
    if (![minimumImpulseNs, liftKg, cellSideM].every((x) => finite(x) && x > 0))
      invalid('schema', 'sand')
    if (decl.quantity !== 'mass' || decl.unit !== 'kg') invalid('unit', 'quantity')
    switch (decl.rule) {
      case 'sand.lift@1':
        if (event.unit !== 'N*s') invalid('unit', 'contact')
        return event.amount >= minimumImpulseNs ? Math.min(available, liftKg) : 0
      case 'sand.move@1': {
        if (event.unit !== 'm/s') invalid('unit', 'wind')
        const volume = cellSideM ** 3
        const movement = upwind({
          massesKg: [available, 0],
          volumesM3: [volume, volume],
          seconds: (event.toUs - event.fromUs) / 1e6,
          faces: [{ id: decl.id, from: 0, to: 1, velocityMps: event.amount, areaM2: cellSideM ** 2 }],
        })
        if (!movement.ok) throw new EngineFault(movement.error)
        return movement.value.massesKg[1]
      }
      case 'sand.settle@1':
        if (event.unit !== 'ratio') invalid('unit', 'settle')
        if (event.amount > 1) invalid('balance', 'settle')
        return event.amount * available
      default:
        invalid('rule', 'exchange')
    }
  }
}

export type DustView = Readonly<{
  source: string
  component: string
  revision: number
  representedKg: number
  voxelKg: number
  points: readonly (Particle & { massKg: number })[]
}>

/** Split one committed inventory cell into disjoint display weights. These
 * ephemeral points cannot be used as persistent contact identities. */
export function dustView(
  state: TransferState,
  source: string,
  component: string,
  particles: readonly Particle[],
  fraction: number,
): Result<DustView> {
  return attempt(
    () => {
      if (!finite(fraction) || fraction < 0 || fraction > 1) invalid('overlap', 'fraction')
      const air = state.balances.find((b) => b.id === source && b.component === component)
      if (!air) invalid('missing', 'source')
      if (air.unit !== 'kg') invalid('unit', 'source')
      if (!finite(air.amount) || air.amount < 0) invalid('balance', 'source')
      const representedKg = air.amount * fraction
      const count = representedKg > 0 ? Math.ceil(particles.length * fraction) : 0
      if (representedKg > 0 && !count) invalid('missing', 'particles')
      const points = particles.slice(0, count).map(({ position, velocity }, i) => {
        if (
          !position.every(finite) ||
          !velocity.every(finite) ||
          position.length !== 3 ||
          velocity.length !== 3
        )
          invalid('schema', 'particles', i)
        return {
          position: [...position] as Vec3,
          velocity: [...velocity] as Vec3,
          massKg: representedKg / count,
        }
      })
      return {
        source,
        component,
        revision: state.revision,
        points,
        representedKg,
        voxelKg: air.amount - representedKg,
      }
    },
    'runtime',
    'field.schema',
  )
}

/** A reusable visible-band inspection of airborne mass, volume and a sun path.
 * The caller supplies independent immutable values for these three sources. */
export function dustOptics(
  options: Readonly<{
    domain: Domain
    owner: string
    source: string
    component: string
    coefficientM2PerKg: number
    startM: Vec3
    displacementM: Vec3
  }>,
) {
  const { domain, owner, source, component, startM, displacementM, coefficientM2PerKg } = options
  if (domain.axes !== 'xyz' || domain.unit !== 'm') invalid('axes', 'domain')
  const air = define(source, {
    domain,
    owner,
    value: { quantity: 'mass', shape: 'scalar', unit: 'kg', support: 'cellTotal', component },
  })
  const volume = define('cellVolume', {
    domain,
    owner,
    value: { quantity: 'volume', shape: 'scalar', unit: 'm^3', support: 'cellTotal' },
  })
  const sun = define('sun', {
    domain,
    owner: 'cloud',
    value: {
      quantity: 'transmittance',
      shape: 'scalar',
      unit: 'ratio',
      support: 'segment',
      band: 'visible',
      basis: 'linear',
    },
  })
  const density = derive('density', 'density@1', [air, volume])
  const extinction = derive('extinction', 'extinction@1', [density], {
    component,
    band: 'visible',
    reconstruction: 'uniform',
    coefficient: coefficientM2PerKg,
  })
  const ray = derive('eye', 'transmittance@1', [extinction], {
    displacement: [...displacementM],
    unit: 'm',
    path: 'eye',
    band: 'visible',
    steps: 1,
  })
  const point = { x: startM[0], y: startM[1], z: startM[2] }
  const eye = at(ray, point)
  return {
    fields: [air, volume, sun, density, extinction, ray],
    outputs: { eye, direct: multiply(eye, at(sun, point)) },
  }
}

export type CloudMotion = Readonly<{ atUs: number; offsetM: number; windMps: number }>

/** Consume a linear wind segment exactly once in the producer's clock. */
export function cloudOffset(
  previous: CloudMotion,
  segment: Readonly<{ fromUs: number; toUs: number; endMps: number }>,
): Result<CloudMotion> {
  return attempt(
    () => {
      const { fromUs, toUs, endMps } = segment
      if (
        !Number.isSafeInteger(fromUs) ||
        !Number.isSafeInteger(toUs) ||
        fromUs < 0 ||
        toUs <= fromUs ||
        fromUs !== previous.atUs
      )
        invalid('stale', 'fromUs')
      const offsetM = previous.offsetM + (previous.windMps + endMps) * 0.5 * ((toUs - fromUs) / 1e6)
      if (![previous.offsetM, previous.windMps, offsetM, endMps].every(finite)) invalid('schema', 'wind')
      return { atUs: toUs, offsetM, windMps: endMps }
    },
    'runtime',
    'field.schema',
  )
}

export type CloudSlab = Readonly<{
  centerM: number
  widthM: number
  bottomM: number
  depth: number
  periodM?: number
}>
/** Trace a projected optical mask at cloud base. Depth is an integrated
 * path quantity. An absent period explicitly denotes a nonrepeating source. */
export function cloudRay(
  slab: CloudSlab,
  motion: CloudMotion,
  originM: Vec3,
  direction: Vec3,
): Result<Readonly<{ atUs: number; hitXM: number; transmittance: number }>> {
  return attempt(
    () => {
      const { centerM, widthM, bottomM, depth, periodM } = slab
      if (
        ![centerM, widthM, bottomM, depth, motion.offsetM].every(finite) ||
        widthM <= 0 ||
        depth < 0 ||
        !(direction[1] > 0) ||
        bottomM < originM[1] ||
        originM.length !== 3 ||
        direction.length !== 3 ||
        !originM.every(finite) ||
        !direction.every(finite) ||
        !Number.isSafeInteger(motion.atUs) ||
        motion.atUs < 0
      )
        invalid('support', 'cloud')
      const hitXM = originM[0] + ((bottomM - originM[1]) * direction[0]) / direction[1]
      let relative = hitXM - (centerM + motion.offsetM)
      if (periodM !== undefined) {
        if (!finite(periodM) || periodM <= 0) invalid('support', 'periodM')
        relative -= Math.floor(relative / periodM + 0.5) * periodM
      }
      if (!finite(relative)) invalid('support', 'ray')
      const inside = relative >= -widthM / 2 && relative < widthM / 2
      return { atUs: motion.atUs, hitXM, transmittance: inside ? Math.exp(-depth) : 1 }
    },
    'runtime',
    'field.schema',
  )
}

/** Integrate one linear band against a response. A mean may serve a uniform
 * response but cannot determine arbitrary reflection directions. */
export function directionalLight(
  radiance: Readonly<{ bins: readonly number[] } | { mean: number }>,
  response: readonly number[],
): Result<number> {
  return attempt(
    () => {
      if (!response.length || !response.every((v) => finite(v) && v >= 0)) invalid('support', 'response')
      if ('mean' in radiance && response.some((v) => v !== response[0])) invalid('loss', 'direction')
      if ('bins' in radiance && radiance.bins.length !== response.length) invalid('support', 'bins')
      let value = 0
      for (let i = 0; i < response.length; ++i) {
        const light = 'bins' in radiance ? radiance.bins[i] : radiance.mean
        if (!finite(light) || light < 0) invalid('schema', 'radiance')
        value += light * response[i]
      }
      if (!finite(value)) invalid('balance', 'radiance')
      return value
    },
    'runtime',
    'field.schema',
  )
}
