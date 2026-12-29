import { z } from 'zod'
import { EngineFault, operation } from '../../engine'
import { gradeMaterial, type MaterialGrade } from './research-quality'
import { average } from './research-samples'

const resolutions = [512, 1024, 2048, 4096, 8192]
const lights = ['diffuse', 'directional', 'hdri'] as const
const shapes = ['plane', 'sphere', 'cube', 'torus'] as const
const pitches = [0.1, 0.5, 2, 8]
const angles = [0, 45, 75]
const paths = ['direct', 'baked', 'hybrid'] as const
const apis = ['webgpu', 'webgl2'] as const

/** One independent measurement. Opposed controls and auxiliary lights share the same observation. */
export type MaterialCondition = Readonly<{
  id: string
  resolution: number
  light: (typeof lights)[number]
  shape: (typeof shapes)[number]
  mmPerPixel: number
  angle: number
  seed: number
  path: (typeof paths)[number]
  api: (typeof apis)[number]
}>

/** Enumerate 1,800 representative or 21,600 exhaustive conditions for one candidate. */
export function materialConditions(
  split: 'development' | 'holdout' = 'development',
  coverage: 'representative' | 'full' = 'representative',
): MaterialCondition[] {
  const conditions: MaterialCondition[] = []
  const start = split === 'holdout' ? 101 : 8
  for (const api of apis)
    for (const path of paths)
      for (let seed = start; seed < start + 5; seed++)
        for (const [r, resolution] of resolutions.entries())
          for (const [l, light] of lights.entries())
            for (const [g, shape] of shapes.entries())
              for (const [d, mmPerPixel] of pitches.entries())
                for (const [a, angle] of angles.entries()) {
                  if (
                    coverage === 'representative' &&
                    (d !== (r + l + g) % 4 || a !== (r + l + 2 * g) % 3)
                  )
                    continue
                  const id = [api, path, seed, r, l, g, d, a].join('/')
                  conditions.push({ id, resolution, light, shape, mmPerPixel, angle, seed, path, api })
                }
  return conditions
}

// All measurements pass the uniqueness check before any operation computes a mean.
function prepareMeans() {
  const inputs = { rows: z.array(z.strictObject({ component: z.int(), score: z.number() })) }
  const rows = operation.inputs(inputs).rows
  const { collection: c, field, lookup } = operation
  const grouped = c.groupBy(
    rows,
    { component: field<number>('component') },
    {
      total: (g) => c.sum(g, field<number>('score')),
      count: c.count,
    },
  )
  const means = c.map(grouped, (g) =>
    operation.fields({
      component: lookup(g, 'component'),
      score: operation.math.divide(lookup(g, 'total'), lookup(g, 'count')),
    }),
  )
  const compiled = operation.compile(means, { inputs })
  if (!compiled.ok) throw new EngineFault(compiled.error)
  const plan = compiled.value
  return (rows: { component: number; score: number }[]) => {
    const result = operation.execute(plan, { inputs: { rows } })
    if (!result.ok) throw new EngineFault(result.error)
    const scores: (number | null)[] = Array(7).fill(null)
    for (const row of result.value) scores[row.component] = row.score
    return gradeMaterial(scores)
  }
}

type Observation = Readonly<{ id: string; grade: MaterialGrade }>
type Sample = { component: number; score: number; seed: number }

/** Validate all IDs against the pinned table. Count maps per resolution/seed and lighting per view,
 * and retain failures and the variance of the independent seed scores per API and path. */
export function gradeMaterialMatrix(
  expected: readonly MaterialCondition[],
  observations: readonly Observation[],
) {
  const reads = new Map<string, MaterialGrade>()
  const conditions = new Map<string, MaterialCondition[]>()
  const ids = new Set<string>(),
    cells = new Set<string>()
  const invalid: string[] = [],
    missing: string[] = []
  if (!expected.length) missing.push('conditions.empty')
  for (const row of expected) {
    const key = row.api + '/' + row.path
    const cell = [key, row.seed, row.resolution, row.shape, row.light, row.angle, row.mmPerPixel].join(
      '/',
    )
    if (ids.has(row.id) || cells.has(cell)) invalid.push('condition.duplicate/' + row.id)
    ids.add(row.id)
    cells.add(cell)
    const route = conditions.get(key) ?? []
    route.push(row)
    conditions.set(key, route)
  }
  for (const { id, grade } of observations) {
    if (!ids.has(id) || reads.has(id)) invalid.push('observation.unexpected/' + id)
    if (grade.status === 'invalid') invalid.push('observation.invalid/' + id)
    else if (grade.status === 'incomplete') missing.push('observation.incomplete/' + id)
    else {
      const checked = gradeMaterial(grade.scores)
      if (checked.status !== grade.status || checked.emss !== grade.emss)
        invalid.push('observation.inconsistent/' + id)
    }
    reads.set(id, grade)
  }
  const means = prepareMeans()
  const routes = [...conditions.entries()].map(([route, rows]) => {
    const samples = new Map<string, Sample>()
    let worstCondition: Readonly<{ id: string; emss: number }> | null = null
    let complete = true
    for (const row of rows) {
      const grade = reads.get(row.id)
      if (!grade) missing.push('observation.missing/' + row.id)
      if (!grade || grade.emss === null || !['pass', 'fail'].includes(grade.status)) {
        complete = false
        continue
      }
      if (!worstCondition || grade.emss < worstCondition.emss)
        worstCondition = { id: row.id, emss: grade.emss }
      const map = row.seed + '/' + row.resolution
      const view = [map, row.shape, row.angle, row.mmPerPixel].join('/')
      for (const [component, score] of grade.scores.entries()) {
        if (score === null) {
          complete = false
          continue
        }
        const key = component + '/' + (component === 0 ? row.id : component === 6 ? view : map)
        const old = samples.get(key)
        if (old && old.score !== score) invalid.push('measurement.conflict/' + row.id + '/' + component)
        samples.set(key, { component, score, seed: row.seed })
      }
    }
    const values = [...samples.values()]
    const summarize = (xs: Sample[]) => means(xs.map(({ component, score }) => ({ component, score })))
    const grade = complete ? summarize(values) : gradeMaterial([])
    const seedScores = complete
      ? [...new Set(rows.map((r) => r.seed))].map((seed) => ({
          seed,
          emss: summarize(values.filter((v) => v.seed === seed)).emss!,
        }))
      : []
    const scores = seedScores.map((x) => x.emss)
    const mean = average(scores)
    return {
      route,
      grade,
      worstCondition,
      seedScores,
      worstSeed: complete ? Math.min(...scores) : null,
      seedVariance: complete ? average(scores.map((x) => (x - mean) ** 2)) : null,
      observations: rows.length,
      measurements: values.length,
    }
  })
  const status: MaterialGrade['status'] = invalid.length
    ? 'invalid'
    : missing.length
      ? 'incomplete'
      : routes.every((x) => x.grade.status === 'pass')
        ? 'pass'
        : 'fail'
  return { status, routes, reasons: [...invalid, ...missing] }
}

/** A blinded, independent vote for a single family after viewing both static and moving scenes. */
export type MaterialVote = Readonly<{
  reviewer: string
  choice: 'generated' | 'equal' | 'reference'
  author?: boolean
  usedForTuning?: boolean
  still: boolean
  motion: boolean
}>

/** Keep the blind human criterion separate from EMSS and report the standard error of the mean. */
export function gradeMaterialVotes(votes: readonly MaterialVote[]) {
  const reviewers = new Set<string>()
  const counts = { generated: 0, equal: 0, reference: 0 }
  const scores: number[] = []
  let invalid = false
  for (const vote of votes) {
    if (vote.author || vote.usedForTuning || !vote.still || !vote.motion) continue
    if (!vote.reviewer || reviewers.has(vote.reviewer) || !Object.hasOwn(counts, vote.choice)) {
      invalid = true
      continue
    }
    reviewers.add(vote.reviewer)
    counts[vote.choice]++
    scores.push(vote.choice === 'generated' ? 1 : vote.choice === 'equal' ? 0.5 : 0)
  }
  const n = scores.length
  const mean = n ? average(scores) : null
  const standardError = n > 1 ? Math.sqrt(average(scores.map((x) => (x - mean!) ** 2)) / (n - 1)) : null
  const status: MaterialGrade['status'] = invalid
    ? 'invalid'
    : n < 24
      ? 'incomplete'
      : mean! >= 0.45
        ? 'pass'
        : 'fail'
  return { status, n, counts, mean, standardError, excluded: votes.length - n }
}
