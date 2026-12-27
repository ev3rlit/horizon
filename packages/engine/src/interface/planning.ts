import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { EngineFault, issue } from '../result.js'
import type { WorldPlan, WorldReplay, WorldSnapshot } from '../worlds/index.js'
import { play } from '../worlds/replay.js'
import { readWorldSnapshot, requirePortable } from '../worlds/snapshot.js'
import { identifier, within } from './delegation-state.js'
import { combineVerdicts, judgeGoal, type GoalSample, type GoalMode, type Verdict } from './goals.js'

type Group<T> = { all: readonly T[] } | { any: readonly T[] }
export type PlanCondition =
  string | { all: readonly PlanCondition[] } | { any: readonly PlanCondition[] }
export type PlanGoal =
  { mode: GoalMode; when: PlanCondition } | { all: readonly PlanGoal[] } | { any: readonly PlanGoal[] }
export type GoalFrame = Omit<GoalSample, 'goal' | 'version' | 'condition'> & {
  conditions: Readonly<Record<string, boolean | null>>
}

const conditionSchema: z.ZodType<PlanCondition> = z.lazy(() =>
  z.union([
    identifier,
    z.strictObject({ all: z.array(conditionSchema).nonempty() }),
    z.strictObject({ any: z.array(conditionSchema).nonempty() }),
  ]),
)
const goalSchema: z.ZodType<PlanGoal> = z.lazy(() =>
  z.union([
    z.strictObject({ mode: z.enum(['at', 'reach', 'maintain']), when: conditionSchema }),
    z.strictObject({ all: z.array(goalSchema).nonempty() }),
    z.strictObject({ any: z.array(goalSchema).nonempty() }),
  ]),
)

function group<T>(g: Group<T>, read: (item: T) => Verdict): Verdict {
  if ('all' in g) return combineVerdicts(g.all.map(read))
  const terms = g.any.map(read)
  if (terms.includes('met')) return 'met'
  if (terms.includes('pending')) return 'pending'
  return terms.includes('unknown') ? 'unknown' : 'missed'
}

function invalid(key: string): never {
  throw new EngineFault(issue('plan.invalid', { phase: 'validation', path: [key] }))
}

/** Group predicates inside a time window for concurrent evidence. Group judgments outside
 * the window for independent witnesses, preserving pending and missing observations. */
export function judgeGoalSet(
  goal: PlanGoal,
  frames: readonly GoalFrame[],
  throughUs: number,
  closed: boolean,
): Verdict {
  checkTree(goal)
  checkTree(frames)
  if (!goalSchema.safeParse(goal).success || !Array.isArray(frames)) invalid('goal')
  function test(term: PlanCondition, values: GoalFrame['conditions']): Verdict {
    if (typeof term !== 'string') return group(term, (child) => test(child, values))
    if (!Object.hasOwn(values, term) || values[term] === null) return 'unknown'
    if (typeof values[term] !== 'boolean') invalid('condition')
    return values[term] ? 'met' : 'missed'
  }
  function evaluate(part: PlanGoal): Verdict {
    if (!('mode' in part)) return group(part, evaluate)
    const samples: GoalSample[] = frames.map(({ conditions, ...stamp }) => {
      if (typeof conditions !== 'object' || !conditions || Array.isArray(conditions))
        invalid('conditions')
      const value = test(part.when, conditions)
      return { ...stamp, condition: value === 'unknown' ? null : value === 'met' }
    })
    return judgeGoal(part.mode, samples, throughUs, closed)
  }
  return evaluate(goal)
}

const options = z.strictObject({
  strategy: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('explicit'), id: identifier }),
    z.strictObject({ kind: z.literal('best'), prefer: z.enum(['min', 'max']) }),
  ]),
  limit: z.int().nonnegative(),
  limits: z.record(identifier, z.int().nonnegative()),
})
export type PlanSelection = z.infer<typeof options> & {
  /** Original orders sharing this permission and budget. */
  orders: readonly { status: string }[]
}
export type PlanForecast = {
  score: number
  cost: Record<string, number>
  satisfied: boolean
  available?: boolean
}
export type PlanComparison<Id extends string, F extends PlanForecast> = {
  candidates: (F & { id: Id; reason?: 'limit' | 'unmet' | 'unavailable' | 'explicit' })[]
  unchecked: Id[]
  stop: 'unconfirmed' | 'limit' | 'complete'
  selected?: Id
}

/** Compare a finite list using the owner's pure forecasts. Selection is a proposal only.
 * A missing receipt blocks replacement before prediction. Stable IDs resolve equal scores. */
export function comparePlans<T extends { id: string }, F extends PlanForecast>(
  policy: PlanSelection,
  candidates: readonly T[],
  predict: (candidate: T) => F,
): PlanComparison<T['id'], F> {
  checkTree(policy)
  const { orders, ...raw } = policy
  checkTree(candidates)
  if (!Array.isArray(orders) || !Array.isArray(candidates)) invalid('candidates')
  const { strategy, limit, limits } = options.parse(raw)
  const choices = freeze(structuredClone(candidates))
  const ids = choices.map((c) => c.id)
  if (ids.some((id) => !identifier.safeParse(id).success) || new Set(ids).size !== ids.length)
    invalid('id')
  const result: PlanComparison<T['id'], F> = { candidates: [], unchecked: [], stop: 'complete' }
  if (orders.some((o) => !['rejected', 'applied', 'cancelled'].includes(o.status))) {
    result.stop = 'unconfirmed'
    result.unchecked = ids
    return freeze(result)
  }
  let best = 0
  for (const candidate of choices.slice(0, limit)) {
    const prediction = predict(candidate)
    checkTree(prediction)
    if (
      !prediction ||
      !prediction.cost ||
      typeof prediction.cost !== 'object' ||
      Array.isArray(prediction.cost) ||
      !within(prediction.cost, prediction.cost) ||
      Object.keys(prediction.cost).length !== Object.keys(limits).length ||
      Object.keys(prediction.cost).some((key) => !Object.hasOwn(limits, key)) ||
      !Number.isFinite(prediction.score) ||
      typeof prediction.satisfied !== 'boolean' ||
      ('available' in prediction && typeof prediction.available !== 'boolean') ||
      'reason' in prediction ||
      'id' in prediction
    )
      invalid('forecast')
    const { id } = candidate
    const row: PlanComparison<T['id'], F>['candidates'][number] = { ...structuredClone(prediction), id }
    result.candidates.push(row)
    if (row.available === false) row.reason = 'unavailable'
    else if (!within(row.cost, limits)) row.reason = 'limit'
    else if (!row.satisfied) row.reason = 'unmet'
    else if (strategy.kind === 'explicit' && strategy.id !== id) row.reason = 'explicit'
    else {
      const score = strategy.kind === 'best' && strategy.prefer === 'min' ? -row.score : row.score
      if (result.selected === undefined || score > best || (score === best && id < result.selected)) {
        result.selected = id
        best = score
      }
    }
  }
  result.unchecked = ids.slice(limit)
  if (result.unchecked.length) result.stop = 'limit'
  return freeze(result)
}

/** Evaluate only portable World inputs on a fresh isolated replay. Live handlers are never
 * forwarded. The trusted owner must classify every external boundary before simulation. */
export function previewPlan(
  plan: WorldPlan,
  saved: WorldSnapshot,
  replay: WorldReplay,
  effects: Readonly<Record<string, 'capture' | 'external' | 'unknown'>>,
) {
  checkTree(effects)
  if (!effects || typeof effects !== 'object' || Array.isArray(effects)) invalid('effects')
  const source = readWorldSnapshot(saved)
  for (const [name, mode] of Object.entries(effects))
    if (mode !== 'capture')
      throw new EngineFault(issue('plan.unisolated', { phase: 'validation', path: ['effects', name] }))
  const games = [
    plan.definition(source.definition).plan,
    ...source.scenes.map((place) => plan.scene(place.scene)),
  ]
  function requireCaptured(name: string) {
    if (!Object.hasOwn(effects, name))
      throw new EngineFault(
        issue('plan.undeclaredOutput', { phase: 'validation', path: ['effects', name] }),
      )
  }
  for (const game of games) {
    requirePortable(plan, game, ['simulation'])
    for (const rule of game.graph.rules) for (const name of rule.emits) requireCaptured(name)
  }
  // play forks a prediction world and collects output requests instead of dispatching them.
  const isolated = plan.create()
  try {
    const result = play(isolated, source, replay)
    for (const { output } of result.requests) requireCaptured(output.name)
    return result
  } finally {
    isolated.close()
  }
}
