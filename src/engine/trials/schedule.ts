import { z } from 'zod'
import { standardAlgebra } from '../composition/algebra.js'
import type { ReplayPlan } from '../composition/recording.js'
import { rowPlanner, type RowPartition } from './rows.js'
import type { GameGraph } from '../composition/plan.js'
import type { Simulation } from '../composition/simulation.js'
import {
  atRevision,
  maxStructuralChanges,
  type EditReport,
  type StructuralChange,
} from '../composition/structure.js'
import { checkTree, freeze } from '../declarations.js'
import { asIssue, attempt, EngineFault, err, issue, ok, type Result } from '../result.js'
import { runTask } from '../tasks.js'
import { maxTrialWorkers, partitions, usual, type DispatchOptions, type TrialPool } from './dispatch.js'
import type { TrialReport, Trials, TrialTrace } from './schema.js'

const count = z.int().nonnegative()
const mode = z.enum(['serial', 'auto', 'parallel'])
export const trialScheduleSchema = z.strictObject({
  kind: z.literal('trials.schedule'),
  version: z.literal(1),
  requested: mode,
  selected: z.enum(['serial', 'parallel']),
  reason: z.enum([
    'requested',
    'unknown-host-access',
    'no-workers',
    'single-job',
    'small-workload',
    'independent-runs',
    'independent-rows',
  ]),
  resident: z.boolean(),
  estimate: z.strictObject({ activations: count, samples: count, threshold: count }),
  // The shared plan is immutable. A job owns either entire recordings or
  // the half-open row range [start,end) of one broadcast recording.
  jobs: z.array(
    z.strictObject({
      slot: count,
      runs: z.array(count),
      rows: z.strictObject({ start: count, end: count }).optional(),
      reads: z.literal('immutable-plan'),
      writes: z.literal('private-simulations'),
    }),
  ),
  join: z.literal('declaration-order'),
})
export type TrialSchedule = z.infer<typeof trialScheduleSchema>
export type ScheduleOptions = DispatchOptions & { mode?: TrialSchedule['requested']; pool?: TrialPool }
export type ScheduledTrials = Readonly<{ schedule: TrialSchedule; report: TrialReport }>
export type TrialChanges = (trace: TrialTrace, id: string, index: number) => readonly StructuralChange[]

function invalidSize() {
  throw new EngineFault(issue('trial.size', { phase: 'validation', kind: 'rejection', path: ['size'] }))
}

// Estimate work from linked broadcast and targeted rules. Unknown reactive
// cascades, data-dependent branches and timer costs are not assumed to pay
// for transfer. Saturation keeps even very dense time grids representable.
function cost(graph: GameGraph, ir: Trials) {
  const events = new Map<string, number>()
  for (const { trigger, entity } of graph.rules) {
    if (trigger.kind !== 'event') continue
    for (const name of [trigger.name, entity + '.' + trigger.name])
      events.set(name, (events.get(name) ?? 0) + 1)
  }
  let activations = 0,
    samples = 0
  for (const { recording } of ir.runs) {
    const { step, through, inputs, samples: extra } = recording
    const interval = typeof step === 'number' ? step : step ? step.window / step.count : Infinity
    samples += Math.min(200000, 2 + extra.length + Math.floor(through / interval) + inputs.length)
    for (const entry of inputs) {
      if (entry.at > through) break
      const key = entry.entity ? entry.entity + '.' + entry.event : entry.event
      activations += events.get(key) ?? 0
    }
  }
  return { activations, samples }
}

type Dispatch = (pool: TrialPool, options?: DispatchOptions) => Promise<Result<TrialReport>>
export function scheduler(
  ir: Trials,
  graph: GameGraph,
  first: ReplayPlan,
  run: () => Result<TrialReport>,
  execute: (
    pool: TrialPool,
    options?: DispatchOptions,
    partition?: RowPartition,
  ) => Promise<Result<TrialReport>>,
) {
  const slice = rowPlanner(ir, graph, first)
  const unknown = graph.operations.some((operation) => !standardAlgebra.resolve(operation.id))
  let estimate: ReturnType<typeof cost> | undefined
  function select({ mode: input = 'auto', pool }: ScheduleOptions = {}): Result<TrialSchedule> {
    return attempt<TrialSchedule>(
      () => {
        const requested = mode.parse(input)
        const size = pool?.size ?? 1
        if (!Number.isSafeInteger(size) || size < 1 || size > maxTrialWorkers) invalidSize()
        const { activations, samples } = (estimate ??= cost(graph, ir))
        const canSchedule = !unknown && requested !== 'serial' && size > 1
        const rows = canSchedule && ir.runs.length === 1 ? slice(size) : undefined
        const width = rows?.parts.length ?? Math.min(size, ir.runs.length)
        const resident = !!(
          pool?.prepared &&
          width > 1 &&
          canSchedule &&
          (rows?.parts ?? partitions(ir, width)).every((part, slot) => pool.prepared!(part, slot))
        )
        // Cost units are linked rule activations. A cold lane must pay for
        // startup and linking, and every schedule pays for reply validation.
        const threshold =
          20000 +
          samples * (2 + ir.signals.length) * 4 +
          (resident ? 0 : 3000000 + ir.game.entities.length * 256)
        const reason: TrialSchedule['reason'] =
          requested === 'serial'
            ? 'requested'
            : unknown
              ? 'unknown-host-access'
              : !pool || size < 2
                ? 'no-workers'
                : width < 2
                  ? 'single-job'
                  : requested === 'parallel'
                    ? 'requested'
                    : activations < threshold
                      ? 'small-workload'
                      : rows
                        ? 'independent-rows'
                        : 'independent-runs'
        const selected =
          reason === 'independent-runs' ||
          reason === 'independent-rows' ||
          (requested === 'parallel' && reason === 'requested')
            ? 'parallel'
            : 'serial'
        const jobs: TrialSchedule['jobs'] = Array.from(
          { length: selected === 'parallel' ? width : 1 },
          (_, slot) => ({
            slot,
            runs: [],
            reads: 'immutable-plan',
            writes: 'private-simulations',
          }),
        )
        if (rows && selected === 'parallel') {
          for (const job of jobs) {
            job.runs.push(0)
            job.rows = rows.ranges[job.slot]
          }
        } else for (let i = 0; i < ir.runs.length; i++) jobs[i % jobs.length].runs.push(i)
        return freeze<TrialSchedule>({
          kind: 'trials.schedule',
          version: 1,
          requested,
          selected,
          reason,
          resident,
          estimate: { activations, samples, threshold },
          jobs,
          join: 'declaration-order',
        })
      },
      'validation',
      'trial.schedule',
    )
  }
  const dispatch: Dispatch = (pool, options) =>
    unknown
      ? Promise.resolve(
          err(issue('trial.hostOperation', { kind: 'rejection', phase: 'compile', path: ['game'] })),
        )
      : execute(pool, options)
  async function schedule(options: ScheduleOptions = {}): Promise<Result<ScheduledTrials>> {
    const decision = select(options)
    if (!decision.ok) return decision
    const plan = decision.value
    const result =
      plan.selected === 'parallel'
        ? await execute(options.pool!, options, plan.jobs[0].rows ? slice(plan.jobs.length) : undefined)
        : await runTask<TrialReport>(options.task ?? usual, { mode: 'read', run }, options)
    return result.ok ? ok(Object.freeze({ schedule: plan, report: result.value })) : result
  }
  // Projection is a trusted, pure authoring function. It runs only after
  // all results validate. One structural revision protects the entire join.
  async function edit(
    target: Simulation,
    project: TrialChanges,
    options: ScheduleOptions = {},
  ): Promise<Result<EditReport>> {
    const revision = target.generation
    const result = await schedule(options)
    if (!result.ok) return result
    try {
      const ready: TrialTrace[] = []
      const { report } = result.value
      for (const [index, { result: row }] of report.entries()) {
        if (!row.ok) return row
        if (
          !row.value.complete ||
          row.value.events.some((e) => e.kind === 'error' && e.handling === 'unhandled')
        )
          return err(
            issue('trial.incomplete', { kind: 'rejection', phase: 'runtime', path: ['runs', index] }),
          )
        ready.push(row.value)
      }
      const buffer: StructuralChange[] = [atRevision(revision)]
      for (const [index, trace] of ready.entries()) {
        const changes = project(trace, report[index].id, index)
        checkTree(changes)
        if (!Array.isArray(changes))
          return err(issue('trial.changes', { phase: 'validation', path: ['runs', index] }))
        if (buffer.length + changes.length > maxStructuralChanges)
          return err(
            issue('trial.changeLimit', {
              phase: 'validation',
              path: ['runs', index],
              context: { limit: maxStructuralChanges - 1 },
            }),
          )
        for (const change of changes) buffer.push(change)
      }
      if (options.signal?.aborted)
        return err(issue('task.cancelled', { kind: 'cancelled', phase: 'effect' }))
      if (buffer.length === 1)
        return ok(
          freeze({ generation: target.generation, spawned: [], despawned: [], cancelledWaits: 0 }),
        )
      return target.edit(buffer)
    } catch (error) {
      return err(asIssue(error, 'runtime', 'trial.changes'))
    }
  }
  return { select, schedule, dispatch, edit }
}
