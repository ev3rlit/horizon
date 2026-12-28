import { z } from 'zod'
import {
  attempt,
  checkTree,
  EngineFault,
  jitteredGrid,
  operation,
  type Area,
  type Result,
} from '../engine'
import { freeze } from '../ir/data'
import { fault } from '../ir/fault'
import { idSchema } from '../ir/schema'
import type { Instance } from '../scene/types'
import type { Ground } from './terrain/query'

const areaSchema = z
  .strictObject({
    minX: z.number(),
    minZ: z.number(),
    maxX: z.number(),
    maxZ: z.number(),
  })
  .refine(
    (a) => a.minX < a.maxX && a.minZ < a.maxZ,
    'A scatter area must have positive width and depth.',
  )
const band = (value: z.ZodNumber) =>
  z
    .tuple([value, value])
    .readonly()
    .refine(([lo, hi]) => lo <= hi, 'Expected an increasing interval.')
const ratio = z.number().min(0).max(1)

/** A world-space placement rule. Height, spacing and separation use metres, slope is rise/run,
 * and moisture and density are fractions. Each optional interval includes both endpoints. */
export const scatterRuleSchema = z.strictObject({
  id: idSchema,
  revision: z.int().nonnegative(),
  mesh: z.string().min(1),
  surface: z.string().min(1),
  spacing: z.number().positive(),
  seed: z.int().max(Number.MAX_SAFE_INTEGER - 2),
  density: ratio.default(1),
  minDistance: z.number().nonnegative().default(0),
  height: band(z.number()).optional(),
  slope: band(z.number().nonnegative()).optional(),
  moisture: band(ratio).optional(),
  eligibility: idSchema.optional(),
})
export type ScatterRule = Readonly<z.input<typeof scatterRuleSchema>>
export type ScatterArea = Area
/** Both samplers must cover the requested area plus a minDistance margin on every side. */
export type ScatterSources = Readonly<{
  ground: Pick<Ground, 'height' | 'normal'>
  moisture?: (x: number, z: number) => number
  /** A declared mask must also cover the minimum-distance halo. */
  eligible?: (id: string, x: number, z: number) => boolean
}>
export type ScatterPlan = Readonly<{
  rule: Readonly<z.output<typeof scatterRuleSchema>>
  /** Return only points owned by [minX,maxX) × [minZ,maxZ). No state is shared between calls. */
  place(area: ScatterArea, sources: ScatterSources): Result<readonly Instance[]>
}>

const includes = (range: readonly [number, number] | undefined, value: number) =>
  !range || (range[0] <= value && value <= range[1])

// The underlying operation forms a Cartesian product of two ranges before clipping.
// Bound both that product and the search below before creating either range.
function gridOf(area: Area, spacing: number, distance: number) {
  const cell = (p: number) => Math.floor(p / spacing)
  const halo = {
    minX: area.minX - distance,
    minZ: area.minZ - distance,
    maxX: area.maxX + distance,
    maxZ: area.maxZ + distance,
  }
  const left = cell(halo.minX),
    bottom = cell(halo.minZ),
    right = cell(halo.maxX),
    top = cell(halo.maxZ)
  const width = right - left + 1,
    height = top - bottom + 1
  const radius = Math.ceil(distance / spacing)
  const visits =
    (cell(area.maxX) - cell(area.minX) + 1) *
    (cell(area.maxZ) - cell(area.minZ) + 1) *
    (2 * radius + 1) ** 2
  if (
    ![left, bottom, right + 1, top + 1].every(Number.isSafeInteger) ||
    width * height > 262144 ||
    !Number.isFinite(visits) ||
    visits > 8388608
  )
    throw fault(
      'scatterBudget',
      ['area'],
      'Scatter fewer cells per tile or reduce the separation radius.',
      { cells: width * height, visits },
    )
  return {
    halo,
    left,
    bottom,
    right,
    top,
    radius,
    index: (i: number, j: number) => (i - left) * height + (j - bottom),
  }
}

type Candidate = { i: number; j: number; x: number; y: number; z: number; rank: number }
const earlier = (a: Candidate, b: Candidate) =>
  a.rank < b.rank || (a.rank === b.rank && (a.i < b.i || (a.i === b.i && a.j < b.j)))

/** Compiles a serializable instance rule on the engine's seeded jittered grid.
 * Place at most 262144 candidate cells including the margin and 8388608 neighbour visits per query. */
export function compileScatter(input: ScatterRule): Result<ScatterPlan> {
  return attempt(
    () => {
      checkTree(input)
      const parsed = scatterRuleSchema.safeParse(input)
      if (!parsed.success) {
        const issue = parsed.error.issues[0]
        throw fault(
          'scatterRule',
          issue.path.map((k) => (typeof k === 'number' ? k : String(k))),
          issue.message,
        )
      }
      const rule = freeze(parsed.data)
      const { spacing, seed, density, minDistance, mesh, surface } = rule
      const inputs = { area: areaSchema }
      const grid = jitteredGrid(operation.inputs(inputs).area, { spacing, seed })
      const candidates = operation.collection.map(grid, (site) => {
        const i = operation.lookup(site, 'i')
        const j = operation.lookup(site, 'j')
        return operation.fields({
          i,
          j,
          x: operation.lookup(site, 'x'),
          z: operation.lookup(site, 'z'),
          rank: operation.math.keyedRandom(i, j, seed + 2),
        })
      })
      const plan = operation.compile(candidates, { inputs })
      if (!plan.ok) throw new EngineFault(plan.error)
      const compiled = plan.value

      function place(area: Area, sources: ScatterSources): Result<readonly Instance[]> {
        return attempt(
          () => {
            const { ground, moisture } = sources
            const read = areaSchema.safeParse(area)
            if (!read.success) throw fault('scatterArea', ['area'], read.error.issues[0].message)
            const bounds = read.data
            if (rule.moisture && !moisture)
              throw fault('scatterInput', ['moisture'], 'This rule needs a moisture sampler.')
            if (rule.eligibility && !sources.eligible)
              throw fault('scatterInput', ['eligibility'], 'The rule requires an eligibility mask.')
            if (density === 0) return []
            const { halo, left, bottom, right, top, radius, index } = gridOf(
              bounds,
              spacing,
              minDistance,
            )
            const sites = operation.execute(compiled, { inputs: { area: halo } })
            if (!sites.ok) throw new EngineFault(sites.error)
            const eligible = new Map<number, Candidate>()
            for (const { i, j, x, z, rank } of sites.value) {
              if (rank >= density) continue
              if (rule.eligibility) {
                const include = sources.eligible!(rule.eligibility, x, z)
                if (typeof include !== 'boolean')
                  throw fault('scatterInput', ['eligibility'], 'Expected a boolean mask sample.', {
                    i,
                    j,
                  })
                if (!include) continue
              }
              const y = ground.height(x, z)
              if (!Number.isFinite(y))
                throw fault('scatterInput', ['height'], 'Expected a finite ground height.', { i, j })
              if (!includes(rule.height, y)) continue
              if (rule.slope) {
                const [nx, ny, nz] = ground.normal(x, z)
                if (!(ny > 0) || ![nx, ny, nz].every(Number.isFinite))
                  throw fault('scatterInput', ['slope'], 'Expected a finite upward ground normal.', {
                    i,
                    j,
                  })
                if (!includes(rule.slope, Math.hypot(nx, nz) / ny)) continue
              }
              if (rule.moisture) {
                const wet = moisture!(x, z)
                if (!Number.isFinite(wet) || wet < 0 || wet > 1)
                  throw fault('scatterInput', ['moisture'], 'Expected a moisture fraction.', { i, j })
                if (!includes(rule.moisture, wet)) continue
              }
              eligible.set(index(i, j), { i, j, x, y, z, rank })
            }
            // Local priority thinning: compare against every eligible neighbour, even one
            // blocked itself. This bounds the halo and makes density increases monotone.
            const result: Instance[] = []
            next: for (const p of eligible.values()) {
              if (p.x < bounds.minX || p.x >= bounds.maxX || p.z < bounds.minZ || p.z >= bounds.maxZ)
                continue
              if (radius > 0)
                for (let i = Math.max(left, p.i - radius); i <= Math.min(right, p.i + radius); i++) {
                  for (let j = Math.max(bottom, p.j - radius); j <= Math.min(top, p.j + radius); j++) {
                    const q = eligible.get(index(i, j))
                    if (q && earlier(q, p) && Math.hypot(q.x - p.x, q.z - p.z) < minDistance)
                      continue next
                  }
                }
              result.push({
                id: `${rule.id}@${rule.revision}:${p.i}:${p.j}:0`,
                mesh,
                surface,
                position: [p.x, p.y, p.z],
              })
            }
            return result
          },
          'runtime',
          'render.scatterInput',
        )
      }
      return Object.freeze({ rule, place })
    },
    'compile',
    'render.scatterRule',
  )
}
