import { digest, snapshot } from '../../cinematic/data.js'
import { reject, grid, type Source, type Region, type XY, type GridInput } from './source.js'
import { type Plan } from './profile.js'
import { execute, type Bindings, type Options, type Descriptor } from './execute.js'

export { conditionSchema, conditionalDescriptor, type Condition } from './conditions.js'

export function region(source: Source, physical: Region): Region {
  const { step, origin, shape, sample } = source.context
  const offset = sample === 'center' ? 0.5 : 0
  function index(x: number, d: number) {
    if (!Number.isFinite(x)) reject('invalidGrid')
    return Math.min(shape[d], Math.max(0, Math.ceil((x - origin[d]) / step[d] - offset)))
  }
  return physical.map(([x, y]) => [index(x, 0), index(y, 1)]) as unknown as Region
}
type Target = { width: number; height: number; origin: XY; step: XY }
function taps(i: number, origin: number, step: number, start: number, dx: number, nearest: boolean) {
  const a = (start + i * dx - origin) / step,
    b = (start + (i + 1) * dx - origin) / step
  if (nearest) return [[Math.floor((a + b) / 2), 1]]
  if (dx >= step) {
    const points: number[][] = []
    for (let j = Math.floor(a); j < Math.ceil(b); j++) {
      const overlap = Math.min(b, j + 1) - Math.max(a, j)
      if (overlap > 0) points.push([j, overlap / (b - a)])
    }
    return points
  }
  const center = (a + b - 1) / 2,
    left = Math.floor(center),
    u = center - left
  return [
    [left, 1 - u],
    [left + 1, u],
  ]
}
/** Explicit center-sampled alignment. Average the footprint when shrinking; never fill gaps. */
export function resample(
  source: GridInput,
  target: Target,
  method: 'continuous' | 'categorical' = 'continuous',
): GridInput {
  if (
    !['continuous', 'categorical'].includes(method) ||
    target.step.length !== 2 ||
    target.origin.length !== 2 ||
    !Number.isSafeInteger(target.width * target.height) ||
    source.sample === 'node' ||
    source.weights ||
    !target.step.every((x) => x > 0 && Number.isFinite(x)) ||
    !target.origin.every(Number.isFinite) ||
    ![target.width, target.height].every((x) => Number.isSafeInteger(x) && x > 0)
  )
    reject('invalidGrid')
  const { context, stamp } = grid(source)
  const { origin, step } = context
  const size = target.width * target.height
  const values = new Float64Array(size),
    validity = new Uint8Array(size).fill(1)
  const axis = (i: number, d: number) =>
    taps(i, origin[d], step[d], target.origin[d], target.step[d], method === 'categorical')
  for (let i = 0; i < size; i++) {
    const x = i % target.width,
      y = Math.floor(i / target.width)
    for (const [v, wy] of axis(y, 1))
      for (const [u, wx] of axis(x, 0)) {
        if (wx * wy === 0) continue
        const k = u + source.width * v
        const state =
          u < 0 || v < 0 || u >= source.width || v >= source.height ? 2 : (source.validity?.[k] ?? 1)
        if (state === 1) values[i] += source.values[k] * wx * wy
        else if (validity[i] === 1 || state > validity[i]) validity[i] = state
      }
  }
  return {
    ...source,
    ...target,
    values,
    validity,
    evidence: 'derived',
    encoding: source.encoding ?? 'linear',
    stamp: { ...source.stamp, lineage: digest([stamp, target, method]) },
  }
}
export type Stage = {
  bindings: Bindings
  cost: number
  proof: 'bound' | 'estimate' | 'exact'
  error: number
}
export type Limit = { feature: string; min?: number; max?: number }
/** Evaluate the same plan at successive resolutions. Estimates can only request refinement. */
export async function progressive(
  plan: Plan,
  stages: readonly Stage[],
  limit: Limit,
  budget: number,
  options: Options = {},
) {
  const history: { cost: number; input: string; range?: number[]; status: string }[] = []
  let spent = 0,
    last: Descriptor | undefined
  const low = limit.min ?? -Infinity,
    high = limit.max ?? Infinity
  if (!plan.features.includes(limit.feature) || low > high || !Number.isFinite(budget) || budget < 0)
    reject('constraint')
  let lineage: string | undefined
  for (const stage of stages) {
    const { error, cost, proof } = stage
    if (
      !Number.isFinite(cost) ||
      cost < 0 ||
      !Number.isFinite(error) ||
      error < 0 ||
      (proof === 'exact' && error !== 0) ||
      !['bound', 'exact', 'estimate'].includes(proof)
    )
      reject('invalidStage')
    if (spent + cost > budget) return { status: 'need', reason: 'budget', spent, history }
    const lineageKey = digest(
      plan.required.flatMap((k) => {
        const s = stage.bindings[k]
        if (!s || !('stamp' in s)) return []
        const { owner, scope, clock, at, revision, commit, generation, originRevision } = s.stamp
        const { origin, step, frame, axes, axisUnit, boundary, shape, measure } = s.context
        return [
          {
            k,
            owner,
            scope,
            clock,
            at,
            revision,
            commit,
            generation,
            originRevision,
            origin,
            frame,
            axes,
            axisUnit,
            boundary,
            measure,
            channel: s.channel.role,
            extent: step.map((dx, i) => dx * shape[i]),
          },
        ]
      }),
    )
    if (lineage && lineage !== lineageKey) reject('revisionConflict')
    lineage = lineageKey
    const run = await execute(plan, stage.bindings, options)
    if (!run.ok) return { status: 'error', error: run.error, spent, history }
    last = run.value
    spent += cost
    const f = last.features[limit.feature]
    const x = f.state === 'ok' ? f.value : undefined
    const range = x === undefined ? undefined : [x - error, x + error]
    const status =
      proof === 'estimate' || !range
        ? 'need'
        : range[1] < low || range[0] > high
          ? 'fail'
          : range[0] >= low && range[1] <= high
            ? 'pass'
            : 'need'
    history.push({ status, cost, input: last.input, ...(range ? { range } : {}) })
    if (status !== 'need') return { status, spent, history: snapshot(history), result: last }
  }
  return { status: 'need', reason: 'precision', spent, history, result: last }
}

export { scaleProfile, scaleDescriptor, scaleResiduals, type ScaleOptions } from './residuals.js'
