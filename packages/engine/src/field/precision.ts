import { atLeast, valid, type Observation } from '../observation/index.js'
import { attempt, EngineFault, issue, type Result } from '../result.js'
import type { Evidence } from './reader.js'

type Proof = Pick<Evidence, 'proof' | 'interval'>
function fail(code: string): never {
  throw new EngineFault(issue('field.' + code, { kind: 'rejection' }))
}

/** Resolve a threshold on one immutable projection. A non-certified answer never decides gameplay. */
export function decide(
  observation: Observation,
  threshold: number,
  inspect: (read: Observation, precision: 'current' | 'refined') => Proof,
): Result<Readonly<{ value: boolean; refined: boolean; revision: number }>> {
  return attempt(
    () => {
      if (!Number.isFinite(threshold)) fail('schema')
      for (const precision of ['current', 'refined'] as const) {
        if (!valid(observation)) fail('authority')
        if (observation.quality !== 'exact') fail('stale')
        const answer = inspect(observation, precision)
        if (!valid(observation)) fail('authority')
        if (answer.proof !== 'bound' || !answer.interval) continue
        const value = atLeast(answer.interval, threshold)
        if (value !== null)
          return { value, refined: precision === 'refined', revision: observation.revision }
      }
      return fail('undecided')
    },
    'runtime',
    'field.schema',
  )
}

/** Integral through a nonnegative affine extinction profile on [0,lengthM].
 * The last clipped cell alone incurs a midpoint bias. Omit cells for the exact integral. */
export function linearFog(
  source: Readonly<{ startPerM: number; slopePerM2: number; lengthM: number }>,
  endM: number,
  cells?: number,
): Readonly<{
  transmission: number
  opticalDepth: number
  interval: readonly [number, number]
  proof: 'bound'
}> {
  const { startPerM: a, slopePerM2: b, lengthM: l } = source
  if (
    ![a, b, l, endM, a + b * l].every(Number.isFinite) ||
    l <= 0 ||
    endM < 0 ||
    endM > l ||
    a < 0 ||
    a + b * l < 0
  )
    fail('support')
  if (cells !== undefined && (!Number.isSafeInteger(cells) || cells < 1)) fail('capacity')
  const h = cells === undefined ? 0 : l / cells,
    rest = h === 0 ? 0 : endM % h
  const exact = endM * (a + 0.5 * b * endM)
  const tau = exact + 0.5 * b * rest * (h - rest)
  const bias = (Math.abs(b) * h * h) / 8
  if (![tau, bias, exact].every(Number.isFinite)) fail('unit')
  const round = 16 * Number.EPSILON * Math.max(1, tau, bias)
  return {
    transmission: Math.exp(-tau),
    opticalDepth: tau,
    proof: 'bound',
    interval: [
      Math.max(0, Math.exp(-Math.max(0, tau + bias)) - round),
      Math.min(1, Math.exp(-Math.max(0, tau - bias)) + round),
    ],
  }
}
