import { observation } from '../engine'
import { compile, direct } from '../representation/contract'
import { plan, type Measurement, type Budget } from '../representation/planner'
import { invalid, width } from './hierarchy-store'

/** Measurements for the same publication, hardware and affected population.
 * Staging is a budget for temporary numeric storage, excluding JS objects. */
export type EditCosts = Readonly<{
  profile: string
  stageBytes: number
  sample: { profile: string; count: number; affected: number; patchMs: number; replaceMs: number }
}>

/** Choose before materializing the sparse edits. Unknown costs keep the sparse route. */
export function editMethod(count: number, affected: number, bytes: number, costs?: EditCosts) {
  if (!Number.isSafeInteger(affected) || affected < 0 || affected > count) invalid('affected')
  if (!costs) return 'patch'
  const { profile, sample, stageBytes } = costs
  if (
    !profile ||
    !Number.isSafeInteger(stageBytes) ||
    stageBytes < 0 ||
    !sample ||
    ![sample.patchMs, sample.replaceMs].every((ms) => Number.isFinite(ms) && ms >= 0)
  )
    invalid('profile')
  const compatible = sample.profile === profile && sample.count === count && sample.affected === affected
  if (affected && compatible && sample.replaceMs < sample.patchMs && bytes <= stageBytes)
    return 'replace'
  if (affected * width * Float64Array.BYTES_PER_ELEMENT > stageBytes) invalid('capacity')
  return 'patch'
}

/** Measurements must be comparable costs of the same query at the same quality. */
export type HierarchyCosts = Readonly<{
  profile: string
  full?: Measurement
  tree?: Measurement
  previous?: 'full' | 'tree'
  remaining?: number
}>

const methods = ['tree', 'full'] as const
const registry = compile(
  {
    version: 1,
    subject: 'radiance',
    offers: methods.map((id) => ({ id, from: id + 'Rows', use: 'source.direct@1', options: {} })),
    demands: [{ id: 'integral', requires: ['areaTerms'] }],
  },
  { fullRows: { provides: ['areaTerms'] }, treeRows: { provides: ['areaTerms'] } },
  { 'source.direct@1': direct },
)

// The plan compares two implementations over one exact set of terms. No device
// work, raw source values, authority or selection history is retained here.
type Work = {
  revision: number
  from: number
  to: number
  count: number
  leafSize: number
  maxVisits: number
}
type Payload = { workBytes: number; hostBytes: number; uploadBytes: number }
export function select(
  costs: HierarchyCosts,
  work: Work,
  device?: { budget: Budget; full: Payload; tree: Payload },
) {
  if (!costs.profile || (costs.previous !== undefined && !methods.includes(costs.previous)))
    invalid('profile')
  const local = { scope: 'radiance.policy', generation: 1 }
  const grant = observation.authorize({
    ...local,
    id: 'plan',
    span: [0, 1],
    fields: ['fullRows', 'treeRows'],
  })
  const read = observation.pin(
    {
      ...local,
      source: 'live',
      at: 0,
      revision: work.revision,
      committedThrough: 0,
      values: { fullRows: { ...work, method: 'full' }, treeRows: { ...work, method: 'tree' } },
    },
    grant,
  )
  if (!read.ok) invalid('policy')
  try {
    const candidates = work.maxVisits < work.to - work.from ? (['tree'] as const) : methods
    const feasible = candidates.filter((method) => !device || costs[method]?.profile === costs.profile)
    const choice = plan(
      registry,
      read.value,
      [
        {
          id: 'field',
          demand: 'integral',
          previous: feasible.length === 1 ? undefined : costs.previous,
          remaining: costs.remaining,
          routes: feasible.map((offer) => ({ offer, ...device?.[offer], measurement: costs[offer] })),
        },
      ],
      {
        deviceBytes: 0,
        bottleneck: device ? 'gpuMs' : 'cpuMs',
        ...device?.budget,
        automatic: true,
        profile: costs.profile,
      },
    )
    const method = choice.current?.choices[0].offer
    if (method !== 'tree' && method !== 'full') invalid('policy')
    const [input] = registry.evaluate(read.value, [method]) as [Work & { method: 'tree' | 'full' }]
    return input.method
  } finally {
    read.value.release()
    grant.revoke()
  }
}
