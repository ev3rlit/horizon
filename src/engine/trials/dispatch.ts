import { z } from 'zod'
import { seconds } from '../chrono/units.js'
import { keyOf, ticks } from '../composition/plan.js'
import { samplingCursor, type ReplayPlan } from '../composition/recording.js'
import { freeze, walkData } from '../declarations.js'
import { asIssue, EngineFault, err, issue, ok, resultSchema } from '../result.js'
import { runTask, task, timeout, type TaskContext, type TaskOptions, type TaskSpec } from '../tasks.js'
import { joinRows, type RowPartition } from './rows.js'
import { captureNodes, reportLimit, reportNodes } from './capture.js'
import { trialReportSchema, type Trials, type TrialReport, type TrialTrace } from './schema.js'

/** Only the host supplies this port. Declarations never select worker code.
 * One task attempt owns the lifetime of all its partitions. */
export interface TrialPool {
  readonly size: number
  /** True only if this exact partition is still resident in the worker. */
  prepared?(partition: Trials, slot: number): boolean
  run(partition: Trials, context: TaskContext, slot: number): Promise<unknown>
}
export type DispatchOptions = TaskOptions & { task?: TaskSpec }
export const maxTrialWorkers = 16
export const usual = task('trials', timeout(seconds(30)))
const response = resultSchema(z.array(z.unknown()).max(2048))

function invalid(slot: number, index?: number): never {
  throw new EngineFault(
    issue('trial.response', {
      kind: 'invariant',
      phase: 'effect',
      path: index === undefined ? [] : ['runs', index],
      context: { slot },
    }),
  )
}

// Structural parsing cannot check a trace against the original sampling
// schedule. Verify cursors and mandatory instants in one forward pass.
function matches(trace: TrialTrace, plan: ReplayPlan, names: string[]) {
  const length = trace.ticks.length
  const { endTick } = plan.schedule
  const nextSample = samplingCursor(plan.schedule)
  const { inputs } = plan.ir
  if (
    trace.ticks[0] !== 0 ||
    trace.cursors.length !== length ||
    Object.keys(trace.values).length !== names.length ||
    names.some((name) => trace.values[name]?.length !== length)
  )
    return false
  let sample = nextSample(),
    cursor = 0,
    prior = 0
  for (const [i, tick] of trace.ticks.entries()) {
    if (tick < prior || tick > endTick || tick > sample) return false
    if (tick === sample) sample = nextSample()
    const next = trace.cursors[i]
    if (next < cursor || next > inputs.length) return false
    while (cursor < next) if (ticks(inputs[cursor++].at) !== tick) return false
    if (cursor < inputs.length && ticks(inputs[cursor].at) < tick) return false
    prior = tick
  }
  let frame = 0,
    stopped = false,
    invariant = false
  for (const event of trace.events) {
    if (event.frame < frame || event.frame >= length) return false
    frame = event.frame
    if (event.kind === 'error') {
      if (event.handling === 'unhandled' && frame === length - 1) {
        stopped = true
        invariant ||= event.error.kind === 'invariant'
      }
    } else {
      const data =
        event.kind === 'output' ? event.output : event.kind === 'effect' ? event.effect : event.decision
      if (ticks(data.time) !== trace.ticks[frame]) return false
    }
  }
  if (!trace.complete) return stopped
  return (
    prior === endTick && !invariant && (cursor === inputs.length || ticks(inputs[cursor].at) > endTick)
  )
}

function readReply(raw: unknown, slot: number) {
  try {
    // Do not retain a full partition if it would already overflow the
    // merged report. Each reply adds a Result wrapper and its ok flag.
    const remaining = walkData(raw, { nodes: reportNodes + 2, depth: 86 })
    return { reply: response.parse(raw), rowNodes: reportNodes - 1 - remaining }
  } catch {
    invalid(slot)
  }
}

function readRow(raw: unknown, slot: number, index: number) {
  try {
    // Both the trace and error have a bounded envelope. Validate the row
    // before allowing the schema to build diagnostics for its contents.
    walkData(raw, { nodes: captureNodes + 4, depth: 82 })
    return trialReportSchema.element.parse(raw)
  } catch {
    invalid(slot, index)
  }
}

// Cache only the last width. All nested inputs were detached and frozen by
// readTrials. A public pool must not infer immutability from Object.freeze
// on an arbitrary host object.
const trusted = new WeakSet<Trials>()
const grouped = new WeakMap<Trials, Trials[]>()
export const trustedPartition = (part: Trials) => trusted.has(part)
export function partitions(ir: Trials, width: number) {
  const previous = grouped.get(ir)
  if (previous?.length === width) return previous
  const parts = Array.from({ length: width }, (): Trials => ({ ...ir, runs: [] }))
  for (const [i, run] of ir.runs.entries()) parts[i % width].runs.push(run)
  for (const part of parts) trusted.add(freeze(part))
  grouped.set(ir, parts)
  return parts
}

export function dispatchTrials(
  ir: Trials,
  plans: ReplayPlan[],
  pool: TrialPool,
  options: DispatchOptions = {},
  partition?: RowPartition,
) {
  return runTask<TrialReport>(
    options.task ?? usual,
    {
      mode: 'read',
      async run(ctx) {
        const { size } = pool
        if (!Number.isSafeInteger(size) || size < 1 || size > maxTrialWorkers)
          return err(issue('trial.size', { phase: 'validation', kind: 'rejection', path: ['size'] }))
        const width = partition?.parts.length ?? Math.min(size, plans.length)
        if (width > size) invalid(size)
        const parts = partition?.parts ?? partitions(ir, width)
        if (partition) for (const part of parts) trusted.add(part)
        const rows: TrialReport = []
        const traces: TrialTrace[] = []
        let remaining = reportNodes - 1
        const cancel = new AbortController()
        const signal = AbortSignal.any([ctx.signal, cancel.signal])
        const context = Object.freeze({ ...ctx, signal })
        async function receive(part: Trials, slot: number) {
          let raw: unknown
          try {
            raw = await pool.run(part, context, slot)
          } catch (error) {
            throw new EngineFault(
              issue('trial.worker', {
                phase: 'effect',
                context: { slot },
                cause: asIssue(error, 'effect', 'worker.failed'),
              }),
            )
          }
          if (signal.aborted) return
          const names = part.signals.map((s) => keyOf(s))
          const { reply, rowNodes } = readReply(raw, slot)
          if (!reply.ok) throw new EngineFault(reply.error)
          if (reply.value.length !== part.runs.length) invalid(slot)
          remaining -= rowNodes
          if (remaining < 0) reportLimit()
          for (const [i, value] of reply.value.entries()) {
            const index = partition ? 0 : slot + i * width
            const row = readRow(value, slot, index)
            if (row.id !== ir.runs[index].id) invalid(slot, index)
            if (row.result.ok) {
              if (!matches(row.result.value, plans[index], names)) invalid(slot, index)
            } else if (row.result.error.code === 'trial.captureLimit') {
              const { path } = row.result.error
              if (path.length !== 2 || path[0] !== 'runs' || path[1] !== i) invalid(slot, index)
              path[1] = index
            }
            if (partition) {
              if (!row.result.ok) invalid(slot, index)
              traces[slot] = row.result.value
            } else rows[index] = row
          }
        }
        try {
          await Promise.all(parts.map(receive))
          if (signal.aborted) return err(signal.reason)
          if (partition) {
            const merged = joinRows(ir, partition, traces)
            if (!merged) invalid(0, 0)
            rows.push({ id: ir.runs[0].id, result: ok(merged) })
          }
          return ok(freeze(rows))
        } catch (error) {
          const failure = asIssue(error, 'effect', 'trial.worker')
          cancel.abort(failure)
          return err(failure)
        }
      },
    },
    options,
  )
}
