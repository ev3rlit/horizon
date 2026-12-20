/** Gameplay parameters in SI units. The presets are artistic starting points. */
export interface SurfaceMaterial {
  /** No permanent or temporary sinkage below this pressure, in Pa. */
  yieldPa: number
  /** Overstress integrated over time for 63% of the available travel, in Pa s. */
  resistance: number
  /** Maximum depression below the undeformed surface, in metres. */
  maxDepth: number
  /** Fraction of travel retained after the elastic response has relaxed. */
  plasticity: number
  /** Fraction of newly displaced plastic volume pushed into the rim. */
  redistribution: number
  /** Half-life of stored plastic load and rim height, in seconds. */
  recovery: number
  /** Half-life of the elastic load, in seconds. */
  rebound: number
}

export const materials = Object.freeze({
  snow: Object.freeze({
    yieldPa: 1600,
    resistance: 16500,
    maxDepth: 0.16,
    plasticity: 0.86,
    redistribution: 0.18,
    recovery: 240,
    rebound: 0.32,
  }),
  mud: Object.freeze({
    yieldPa: 2400,
    resistance: 19400,
    maxDepth: 0.14,
    plasticity: 0.69,
    redistribution: 0.64,
    recovery: 52,
    rebound: 2.4,
  }),
  sand: Object.freeze({
    yieldPa: 4800,
    resistance: 24700,
    maxDepth: 0.078,
    plasticity: 0.94,
    redistribution: 0.78,
    recovery: 14,
    rebound: 0.16,
  }),
}) satisfies Record<string, SurfaceMaterial>

export type MaterialName = keyof typeof materials

/** @internal */
export function checkedMaterial(value: MaterialName | SurfaceMaterial) {
  const m = typeof value === 'string' ? materials[value] : value
  if (
    !m ||
    !Number.isFinite(m.yieldPa) ||
    m.yieldPa < 0 ||
    ![m.resistance, m.maxDepth, m.recovery, m.rebound].every((n) => Number.isFinite(n) && n > 0) ||
    ![m.plasticity, m.redistribution].every((n) => n >= 0 && n <= 1 && Number.isFinite(n))
  )
    throw new RangeError('Invalid deformation material')
  return Object.freeze({ ...m })
}
