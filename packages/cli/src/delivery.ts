import { z } from 'zod'
import {
  deliveryReportSchema,
  eventBatchSchema,
  issue,
  restoreGame,
  snapshotSchema,
  type DrainOptions,
  type EventBatch,
  type Simulation,
} from './core.js'
import { passThrough, runFile, state } from './contracts.js'
import { located, readSource, source, type Diagnose } from './input.js'
import { remapSource } from './locations.js'
import { eventFields, observe, play } from './program.js'
import { ObservedFailure, unwrap } from './protocol.js'
import { recordingGame, recordingInput } from './recordings.js'
import { operation } from './registry.js'

// Engine checkpoints deliberately exclude the host's queued inputs.
// Keep them in separate, independently verified fields for transport.
export const batchContinuation = z.strictObject({
  kind: z.literal('everlight.cli-batch'),
  version: z.literal(1),
  snapshot: snapshotSchema,
  pending: eventBatchSchema,
})
const { diagnostics, diagnosticHandling, diagnosticLocations, omitted } = eventFields
const report = z.strictObject({
  state,
  delivery: deliveryReportSchema,
  pending: eventBatchSchema,
  diagnostics,
  diagnosticHandling,
  diagnosticLocations,
  omitted,
})
const result = z.union([report, deliveryReportSchema, batchContinuation])
const { maxItems } = z.toJSONSchema(eventBatchSchema.shape.items)
const count = z.int().positive()
export const onError = z
  .enum(['stop', 'continue'])
  .describe('Stop at the first error (default) or attempt subsequent messages')
  .optional()
const options = z.strictObject({
  limit: (maxItems === undefined ? count : count.max(maxItems))
    .describe('Maximum messages to attempt at the current tick')
    .optional(),
  onError,
  emit: z
    .enum(['report', 'delivery', 'continuation'])
    .describe('Return a report, raw delivery rows or a portable checkpoint with the untouched suffix')
    .optional(),
  passThrough,
})
type Options = z.output<typeof options>
type Input = { value: EventBatch; diagnose: Diagnose }

/** Bind the entire batch before the first send. A successful drain may still
 * contain rejected commands. Never retry a consumed message. */
export function deliver(
  run: Simulation,
  input: Input,
  options: DrainOptions,
  failure: {
    details: () => object
    accept?: typeof unwrap
    diagnose?: Diagnose
    continuation?: boolean
  },
) {
  const accept = failure.accept ?? unwrap
  const buffer = accept(run.eventBuffer(Math.max(1, input.value.items.length)))
  located(input.diagnose, () => accept(buffer.append(input.value)))
  const delivery = accept(buffer.drain(options))
  const failedIndex = delivery.items.findIndex((row) => row.error)
  const error = delivery.items[failedIndex]?.error ?? delivery.cancelled
  const pending = buffer.pending()
  if (error) {
    const snapshot = failure.continuation && pending.ok ? run.trySnapshot() : undefined
    // A halted engine may disallow snapshot or pending. Keep the primary
    // failure and all previously delivered output even in that case.
    throw new ObservedFailure(
      error,
      {
        ...failure.details(),
        state: run.inspect(),
        delivery,
        ...(failedIndex >= 0 && {
          failedIndex,
          inputLocations: input.diagnose(
            issue(error.code, { kind: error.kind, phase: error.phase, path: ['items', failedIndex] }),
          ),
        }),
        ...(pending.ok ? { pending: pending.value } : { pendingError: pending.error }),
        ...(snapshot &&
          pending.ok &&
          (snapshot.ok
            ? { continuation: checkpoint(snapshot.value, pending.value) }
            : { continuationError: snapshot.error })),
      },
      failure.diagnose?.(error),
    )
  }
  return { delivery, pending: accept(pending) }
}

function checkpoint(snapshot: z.output<typeof snapshotSchema>, pending: EventBatch) {
  return { kind: 'everlight.cli-batch', version: 1, snapshot, pending } as const
}

function simulate(
  run: Simulation,
  input: Input,
  options: Options,
  diagnose: Diagnose,
  events: ReturnType<typeof observe>,
  signal?: AbortSignal,
) {
  try {
    function details() {
      const { outputs: _, ...observed } = events.report()
      return observed
    }
    const { delivery, pending } = deliver(
      run,
      input,
      { signal, onError: options.onError, maxItems: options.limit },
      { diagnose, details, continuation: options.emit === 'continuation' },
    )
    if (options.emit === 'delivery') return delivery
    if (options.emit === 'continuation') return checkpoint(run.snapshot(), pending)
    return { state: run.inspect(), delivery, pending, ...details() }
  } finally {
    run.dispose()
  }
}

export const simulateBatch = operation({
  ...runFile,
  verb: 'simulate',
  summary: 'Deliver messages in order at tick zero in a fresh game',
  args: options.extend({ ...recordingInput, seed: play.seed }),
  result,
  async run({ env }, args) {
    const doc = await readSource(env, args)
    const value = doc.interpret(eventBatchSchema.parse)
    const { plan, diagnose } = await recordingGame(env, args.game, args.plugins)
    const events = observe(false, undefined, diagnose)
    // Outputs are already grouped by input in delivery.items.
    const run = located(diagnose, () =>
      unwrap(plan.tryPrepare({ seed: args.seed, onError: events.observers.onError })),
    )
    return simulate(run, { value, diagnose: doc.diagnose }, args, diagnose, events, env.signal)
  },
})

export const resumeBatch = operation({
  ...runFile,
  verb: 'resume',
  summary: 'Restore a batch continuation and attempt only its pending inputs',
  args: options.extend(source),
  result,
  async run({ env }, args) {
    const doc = await readSource(env, args)
    const saved = doc.interpret(batchContinuation.parse)
    const pending = remapSource(doc.diagnose, doc.diagnose, (path) => ['pending', ...path])
    const diagnose = remapSource(doc.diagnose, doc.diagnose, (path) =>
      path[0] === 'entities' || path[0] === 'systems'
        ? ['snapshot', 'game', ...path]
        : ['snapshot', ...path],
    )
    const events = observe(false, undefined, diagnose)
    const run = located(diagnose, () =>
      restoreGame(saved.snapshot, { onError: events.observers.onError }),
    )
    return simulate(run, { value: saved.pending, diagnose: pending }, args, diagnose, events, env.signal)
  },
})
