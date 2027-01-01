import type { observation } from '../engine'
import type { Program } from './contract'
import { plan, type Consumer, type Decision, type Route } from './planner'
import { read as summary, type Tile } from './statistics'

/** Only offers visible to the planner may appear in the receipt, including rejected routes. */
function select(program: Program, read: observation.Observation, requests: readonly Consumer[]) {
  const decision: Decision = plan(program, read, requests, { deviceBytes: 0 })
  const chosen = decision.current?.choices ?? []
  const entries = [...chosen, ...decision.rejected].map(({ consumer, offer }) => {
    const node = program.offers.find((o) => o.id === offer)!
    const route = requests.find((r) => r.id === consumer)!.routes.find((r) => r.offer === offer)!
    return { consumer, offer, version: route.version ?? decision.version, supply: node.supply }
  })
  return { decision, entries }
}

/** Resolve semantic losses by requesting the first compatible route on the same pinned CPU read.
 * An unavailable page or expired read never authorizes a lookup in the current world. */
export function reobserve(
  program: Program,
  read: observation.Observation,
  request: Pick<Consumer, 'demand' | 'routes'>,
) {
  const receipt = select(program, read, [
    { id: 'detail', demand: request.demand, routes: request.routes },
  ])
  const offer = receipt.decision.current?.choices[0]?.offer
  if (!offer) return { ...receipt, state: 'need', reason: 'precision' } as const
  const [value] = program.evaluate(read, [offer])
  return { ...receipt, state: 'ok', offer, value } as const
}

/** Both statistics are computed on one pinned state. The sum of certified absolute bounds
 * encloses the error in the signed change, including when the approximations are dependent. */
export function compareCoverage(
  program: Program,
  read: observation.Observation,
  request: { demand: string; reference: Route; candidate: Route },
) {
  const demand = program.source.demands.find((d) => d.id === request.demand)
  if (
    !demand ||
    !demand.requires.includes('coverage') ||
    demand.estimated ||
    demand.max?.coverageAbs === undefined ||
    ['basis', 'measure', 'band', 'direction', 'support'].some((key) => !demand.conditions?.[key])
  )
    throw RangeError('coverage.requirement')
  const receipt = select(program, read, [
    { id: 'reference', demand: demand.id, routes: [request.reference] },
    { id: 'candidate', demand: demand.id, routes: [request.candidate] },
  ])
  if (!receipt.decision.current) return { ...receipt, state: 'need', reason: 'precision' } as const
  const entries = ['reference', 'candidate'].map((id) => receipt.entries.find((e) => e.consumer === id)!)
  const [a, b] = entries.map((e) => e.supply)
  if (![a, b].every((s) => s.provides.includes('tile')) || a.conditions?.epoch !== b.conditions?.epoch)
    return { ...receipt, state: 'need', reason: 'conditions' } as const
  const [left, right] = program.evaluate(
    read,
    entries.map((e) => e.offer),
  ) as readonly Tile[]
  const conditions = demand.conditions!
  if (
    [left, right].some(
      (t, i) =>
        t.basis !== conditions.basis ||
        t.measure !== conditions.measure ||
        t.band !== conditions.band ||
        t.direction.join(',') !== conditions.direction ||
        t.epoch !== entries[i].supply.conditions?.epoch,
    )
  )
    return { ...receipt, state: 'need', reason: 'conditions' } as const
  const { coverage: reference, mass } = summary(left)
  const { coverage: candidate, mass: other } = summary(right)
  if (
    reference === null ||
    candidate === null ||
    mass !== other ||
    !Number.isFinite(mass) ||
    ![reference, candidate].every((c) => c >= 0 && c <= 1)
  )
    return { ...receipt, state: 'need', reason: 'support' } as const
  const bound = a.bounds!.coverageAbs.value + b.bounds!.coverageAbs.value
  const delta = candidate - reference
  return {
    ...receipt,
    state: 'ok',
    mass,
    reference,
    candidate,
    delta,
    bound,
    interval: [Math.max(-1, delta - bound), Math.min(1, delta + bound)],
  } as const
}
