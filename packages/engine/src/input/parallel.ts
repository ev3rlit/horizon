import { z } from 'zod'
import { time } from '../chrono/sampling.js'
import { frequency } from '../composition/dsl.js'
import type { Policy } from '../cpu/policy.js'
import { checkTree, freeze } from '../declarations.js'
import * as execution from '../execution/index.js'
import { id } from '../identifier.js'
import { startStream, nextStream, sampleStream } from '../random.js'
import { asIssue, err, ok, type Result } from '../result.js'
import { compile, failure, schema, type Document } from './plan.js'
import { open } from './session.js'
import type { ActionEvent, ActionState, Bindings, Raw, Trace } from './types.js'

/** A closed, ordered set of raw samples and logical clock cuts. No live handles cross threads. */
export interface Lane {
  readonly scope: string
  readonly generation?: number
  readonly player?: string
  readonly slot?: number
  readonly seed?: number
  readonly document: Document
  readonly samples: readonly Raw[]
  readonly throughUs: number
  /** An optional finer schedule; all samples at a time still form one cut. */
  readonly cutsUs?: readonly number[]
  readonly bindings?: Bindings
  readonly full?: boolean
}

export interface LaneResult {
  readonly scope: string
  readonly generation: number
  readonly player: string
  readonly events: readonly ActionEvent[]
  readonly mappings: readonly Trace[]
  readonly states: Readonly<Record<string, ActionState>>
  /** One deterministic per-scope draw for each published trigger, in publication order. */
  readonly draws: readonly number[]
}

const counter = z.int().nonnegative()
const positive = z.int().positive()
const sample = z.strictObject({
  sourceId: id,
  sourceEpoch: positive,
  sequence: positive,
  atUs: counter,
  channel: z.string(),
  value: z.json(),
  player: id.optional(),
  scope: id.optional(),
  generation: positive.optional(),
  repeat: z.boolean().optional(),
  initial: z.boolean().optional(),
})
const lane = z
  .strictObject({
    scope: id,
    generation: positive.optional(),
    player: id.optional(),
    slot: positive.optional(),
    seed: counter.optional(),
    document: schema,
    samples: z.array(sample),
    throughUs: counter,
    cutsUs: z.array(counter).optional(),
    full: z.boolean().optional(),
    bindings: z
      .record(
        id,
        z.strictObject({
          revision: counter,
          value: z.json().optional(),
          authorized: z.boolean().optional(),
          generation: positive.optional(),
        }),
      )
      .optional(),
  })
  .refine(
    (c) =>
      c.samples.every((s) => s.atUs <= c.throughUs) &&
      (c.cutsUs ?? []).every((t, i, all) => t <= c.throughUs && (!i || t > all[i - 1])),
  )
const reply = z.strictObject({
  scope: id,
  generation: positive,
  player: id,
  events: z.array(
    z.object({
      scope: id,
      player: id,
      generation: positive,
      sequence: positive,
      atUs: counter,
      phase: z.enum(['started', 'triggered', 'ongoing', 'canceled', 'completed']),
      actionId: id,
    }),
  ),
  mappings: z.array(
    z.object({ kind: z.literal('mapping'), mapping: z.string(), ordinal: positive, atUs: counter }),
  ),
  states: z.record(id, z.object({ state: z.enum(['idle', 'pending', 'active']), active: z.boolean() })),
  draws: z.array(z.number().min(0).lt(1)),
})

function evaluate(c: Lane): Result<LaneResult> {
  const plan = compile(c.document)
  if (!plan.ok) return plan
  const session = open(plan.value, {
    scope: c.scope,
    generation: c.generation,
    player: c.player,
    slot: c.slot,
    bindings: c.bindings,
    full: c.full,
    seed: c.seed,
    capacity: Math.max(1, c.samples.length),
    trace: true,
    traceLimit: Number.MAX_SAFE_INTEGER,
  })
  if (!session.ok) return session
  const owner = session.value
  try {
    for (const raw of c.samples) {
      const accepted = owner.submit(raw)
      if (!accepted.ok) return accepted
    }
    const events: ActionEvent[] = []
    for (const atUs of [...(c.cutsUs ?? []), c.throughUs]) {
      const row = owner.advance(atUs)
      if (!row.ok) return row
      for (const event of row.value.events) events.push(event)
    }
    const states: Record<string, ActionState> = {}
    for (const action of plan.value.document.actions) {
      const state = owner.state(action.id)
      if (state) states[action.id] = state
    }
    let seed = startStream(c.seed ?? 17, JSON.stringify([owner.scope, owner.generation, owner.player]))
    const draws: number[] = []
    for (const event of events)
      if (event.phase === 'triggered') draws.push(sampleStream((seed = nextStream(seed))))
    return ok({
      scope: owner.scope,
      generation: owner.generation,
      player: owner.player,
      events,
      states,
      draws,
      mappings: owner.trace().filter((e) => e.kind === 'mapping'),
    })
  } finally {
    owner.close()
  }
}

/** Register this adapter in both execution.adapters and execution.executionWorker. */
export const executionAdapter: execution.ExecutionAdapter = freeze({
  registration: { id: 'everlight.input', version: 1, schema: 'input.timeline.v1' },
  work: {
    interpret: { executor: 'cpu', writes: ['intent'], effects: ['publish'], inputs: {}, outputs: {} },
  },
  validate(config) {
    const checked = lane.safeParse(config)
    if (!checked.success) return failure('schema')
    const value = checked.data
    const plan = compile(value.document)
    if (!plan.ok) return plan
    // Restrict transferable lanes to public, non-sensitive input channels.
    if (
      value.samples.some(
        (s) =>
          !Object.hasOwn(plan.value.catalog, s.channel) ||
          plan.value.catalog[s.channel].sensitive ||
          plan.value.catalog[s.channel].direction === 'output',
      )
    )
      return failure('channel')
    const bytes = new TextEncoder().encode(JSON.stringify(config)).byteLength
    return ok({ workBytes: bytes, replyBytes: Math.max(65536, Math.min(16 * 1024 * 1024, bytes * 64)) })
  },
  authorize(scope) {
    return ok({ intent: scope.id + '.intent' })
  },
  compute({ config }) {
    const input = lane.safeParse(config)
    if (!input.success) return failure('schema')
    const row = evaluate(input.data)
    if (!row.ok) return row
    return ok({ row: row.value as unknown as execution.ExecutionData })
  },
  validateResult({ config }, values) {
    const input = lane.safeParse(config),
      result = reply.safeParse(values.row)
    if (!input.success || !result.success || Object.keys(values).length !== 1) return failure('reply')
    const r = result.data
    return r.scope === input.data.scope &&
      r.generation === (input.data.generation ?? 1) &&
      r.player === (input.data.player ?? 'p1') &&
      r.events.every(
        (e, i) =>
          e.sequence === i + 1 &&
          e.scope === r.scope &&
          e.generation === r.generation &&
          e.player === r.player &&
          e.atUs <= input.data.throughUs,
      ) &&
      r.events.filter((e) => e.phase === 'triggered').length === r.draws.length
      ? ok(undefined)
      : failure('reply')
  },
  prepare(_dispatch, value) {
    return value.ok
      ? { status: 'ready', values: {}, outputs: [value.value.row as execution.ExecutionData] }
      : { status: 'failed', retry: false, error: value.error }
  },
})

/** Run an independent timeline per scope and publish all results, in owner order, or none. */
export async function batch(
  host: execution.PolicyHost,
  lanes: readonly Lane[],
  policy?: Policy,
): Promise<
  Result<{
    rows: readonly LaneResult[]
    decision: execution.Decision
    workPerSlot: Readonly<Record<number, number>>
  }>
> {
  try {
    checkTree(lanes)
    const owners: execution.ExecutionOwner[] = []
    for (const candidate of lanes) {
      const checked = lane.safeParse(candidate)
      if (!checked.success) return failure('schema')
      const config = checked.data
      const valid = executionAdapter.validate(config)
      if (!valid.ok) return valid
      owners.push({ scope: { id: config.scope, generation: config.generation ?? 1 }, config })
    }
    // The outer execution tick publishes one closed computation. Only lane cuts advance input time.
    const plan = execution.compileExecution(
      {
        version: 1,
        sources: {},
        maps: {},
        root: {
          kind: 'group',
          id: 'input',
          pause: 'inherit',
          inputs: {},
          outputs: {},
          children: [
            {
              kind: 'unit',
              id: 'intent',
              work: 'interpret',
              clock: 'job',
              when: frequency(1),
              reads: {},
            },
          ],
        },
      },
      { work: executionAdapter.work, contracts: {} },
    )
    if (!plan.ok) return plan
    const job = execution.batch(plan.value, executionAdapter.registration, owners)
    const session = await host.open(execution.request(job, policy ? { policy } : {}))
    if (!session.ok) return session
    try {
      const result = await session.value.advance(
        owners.map(({ scope }) => ({
          scope,
          clock: 'job',
          seq: 1,
          through: 1000000,
          inputs: [],
          cuts: {},
        })),
      )
      if (!result.ok) return result
      const decision = session.value.decision()
      const rows: LaneResult[] = [],
        workPerSlot: Record<number, number> = {}
      for (const [i, row] of result.value.rows.entries()) {
        const receipt = row.report.notices[0]?.receipt
        if (receipt?.status === 'failed') return err(receipt.error)
        if (!receipt || row.outputs.length !== 1 || row.scope.id !== owners[i].scope.id)
          return failure('reply')
        rows.push(row.outputs[0] as unknown as LaneResult)
        if (decision.actual > 0) {
          const slot = decision.placement[i]
          workPerSlot[slot] = (workPerSlot[slot] ?? 0) + 1
        }
      }
      return ok(freeze({ decision, rows, workPerSlot }))
    } finally {
      await session.value.close()
    }
  } catch (error) {
    return err(asIssue(error, 'runtime', 'input.batch'))
  }
}

/** Sample a continuous axis. Deltas accumulate in (afterUs, throughUs], including 0 on the first read. */
export function resample(
  samples: readonly { atUs: number; value: number }[],
  throughUs: number,
  mode: 'hold' | 'linear' | 'delta',
  afterUs = -1,
): number {
  if (
    !Number.isSafeInteger(throughUs) ||
    throughUs < 0 ||
    !Number.isSafeInteger(afterUs) ||
    afterUs > throughUs ||
    afterUs < -1
  )
    throw new RangeError('input.clock')
  const unique: { at: number; value: number }[] = []
  let total = 0
  for (const { atUs: at, value } of samples) {
    const previous = unique.at(-1)
    if (!Number.isSafeInteger(at) || at < 0 || !Number.isFinite(value) || (previous && at < previous.at))
      throw new RangeError('input.order')
    if (previous && previous.at === at) previous.value = value
    else unique.push({ at, value })
    if (at > afterUs && at <= throughUs) total += value
  }
  if (mode === 'delta') {
    if (!Number.isFinite(total)) throw new RangeError('input.range')
    return total
  }
  return time.resample(unique, throughUs, mode).value
}
