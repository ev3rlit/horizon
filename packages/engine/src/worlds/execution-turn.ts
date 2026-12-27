import { z } from 'zod'
import { lastSimulationTick } from '../chrono/ticks.js'
import { sameData } from '../declarations.js'
import { reject, sourcesSchema } from '../execution/schema.js'
import type { Bindings, Notice, Scope, Stamp } from '../execution/types.js'
import { EngineFault, issue, type Result } from '../result.js'
import { WorldClock } from './clock.js'
import { clockSchema, type executionSchema } from './definition.js'
import { ScheduledInputs, type InputState } from './execution-inputs.js'
import { owners, type SchedulerOwner } from './execution-owner.js'
import type { SavedExecutionWorld, WorldAdvance } from './execution.js'
import type { ScheduledExecution } from './execution-scheduler.js'

export function take<T>(input: Result<T>) {
  if (!input.ok) throw new EngineFault(input.error)
  return input.value
}
export function fail(code: string): never {
  throw new EngineFault(issue('world.' + code, { kind: 'rejection' }))
}
export const scopeKey = (scope: Scope) => JSON.stringify([scope.id, scope.generation])

const timeSchema = clockSchema.pick({ source: true, scale: true })
const capacity = 2_000_000
const natural = z.int().nonnegative()
const timingSchema = z.strictObject({
  steps: natural,
  elapsed: natural.max(lastSimulationTick),
  position: natural,
  discarded: z.literal(0),
  visible: z.boolean(),
  deferred: natural,
  fraction: natural.max(999999),
  submicro: z.number().gte(-0.5).lt(0.5),
  through: z.int().min(-1),
  seq: natural,
  blocked: z.boolean(),
  reason: z.enum([
    'idle',
    'shared',
    'local',
    'background',
    'time',
    'paused',
    'stopped',
    'hidden',
    'refused',
  ]),
})
type Reason = z.output<typeof timingSchema>['reason']
export type SavedTurnClock = Readonly<{
  world: SavedExecutionWorld
  clock: string
  time: z.output<typeof timeSchema>
  execution: z.output<typeof executionSchema>
  bounded: boolean
  timing: Readonly<z.output<typeof timingSchema>>
  inputs: InputState
  initial: Bindings['initial']
}>

// WorldClock owns conversion and fractional carry. The execution lane owns
// the closed request and the logical deadline, including event-only work.
export class TurnClock extends WorldClock {
  readonly control: SchedulerOwner | undefined
  private readonly lane
  readonly inputs: ScheduledInputs
  private through = -1
  private seq = 0
  private request?: WorldAdvance
  private blocked = false
  failed = false
  fundEnabled = true
  status: 'accepted' | 'refused' | 'skipped' | 'excluded' = 'excluded'
  reason: Reason = 'idle'
  private readonly bounded: boolean
  readonly owner
  readonly name
  constructor(entry: ScheduledExecution) {
    const time = timeSchema.parse(entry.time ?? {})
    super(clockSchema.parse({ ...time, mode: 'variable' }))
    if (time.source === 'manual') fail('unsupported')
    this.owner = entry.world
    this.name = entry.clock
    this.bounded = z.boolean().parse(entry.bounded ?? false)
    this.control = owners.get(entry.world)
    this.lane = this.control?.readClock?.(this.name)
    this.inputs = new ScheduledInputs(this.name, this.bounded, this.lane)
    if (entry.inputs) this.inputs.enqueue(entry.inputs, -1, true)
  }
  get state() {
    return this.failed
      ? 'failed'
      : this.control?.closed || this.owner.read().stopped
        ? 'stopped'
        : this.lane?.paused
          ? 'paused'
          : 'running'
  }
  get retained() {
    return (
      this.elapsed - Math.max(0, this.lane?.position ?? (this.request ? this.position : this.through))
    )
  }
  override get due() {
    return !!this.request && !this.failed && this.status !== 'excluded'
  }
  enqueue(batch: readonly Stamp[]) {
    if (!this.lane) fail('unsupported')
    if (this.state !== 'running') fail(this.state === 'paused' ? 'paused' : 'closed')
    return this.inputs.enqueue(batch, this.through)
  }
  diagnostics() {
    const first = this.inputs.next
    const due = this.state !== 'running' ? null : take(this.owner.nextDue(this.name))
    const nextDue =
      first === undefined || this.state !== 'running' ? due : Math.min(first, due ?? Infinity)
    return {
      elapsed: this.elapsed,
      position: this.position,
      through: this.through,
      seq: this.seq,
      pending: !!this.request,
      retained: this.retained,
      nextDue,
      lateness: nextDue === null ? 0 : Math.max(0, this.elapsed - nextDue),
      remaining: this.state === 'stopped' ? 0 : this.failed ? null : this.inputs.remaining(this.elapsed),
      queued: this.inputs.queued,
      outstanding: this.inputs.outstanding,
      inputBlocked: this.inputs.blocked,
      timeBlocked: this.blocked,
      deferred: this.deferred,
      reason: this.state === 'running' ? this.reason : this.state,
    }
  }

  // Freeze each interval exactly once. Funding while a request is pending
  // changes elapsed only. The following request is closed after the last turn.
  private closeInterval() {
    if (this.request || this.elapsed === this.through) return
    const q = {
      clock: this.name,
      through: this.elapsed,
      seq: this.seq + 1,
      inputs: this.inputs.through(this.elapsed),
      cuts: {},
    }
    const result = take((this.control ?? this.owner).advance({ ...q, maxTurns: 0 }))
    if (result.waiting[0]?.reason === 'paused') return 'paused'
    this.through = this.elapsed
    this.seq = q.seq
    this.inputs.close(q.inputs)
    if (result.waiting[0]?.reason === 'budget') this.request = q
    else this.inputs.consume(this.through)
  }
  override add(delta: number) {
    this.reason = 'refused'
    this.status = 'refused'
    const { elapsed, fraction, submicro } = this
    try {
      if (this.fundEnabled) {
        super.add(delta)
        if (this.bounded && delta > 0 && (this.blocked || this.retained > capacity))
          throw new EngineFault(
            issue('world.timePressure', {
              kind: 'rejection',
              context: { from: elapsed, to: this.elapsed, capacity },
            }),
          )
      }
      if (
        (!this.lane && this.request && take(this.owner.nextDue(this.name)) === null) ||
        (this.fundEnabled && this.closeInterval() === 'paused')
      ) {
        this.reason = 'paused'
        this.status = 'excluded'
        return
      }
      this.status = this.fundEnabled ? 'accepted' : 'skipped'
      this.reason = 'idle'
      if (this.bounded && this.retained === capacity) this.blocked = true
    } finally {
      if (this.status === 'refused' || this.status === 'excluded') {
        this.elapsed = elapsed
        this.fraction = fraction
        this.submicro = submicro
      }
    }
  }
  run(notices: Notice[]) {
    try {
      const report = take((this.control ?? this.owner).advance({ ...this.request!, maxTurns: 1 }))
      const notice = report.notices[0]
      if (!notice) fail('incomplete')
      notices.push(notice)
      if (notice.receipt.status === 'failed') {
        const { error } = notice.receipt
        const { at, path } = notice.turn.at(-1)!.ticket
        throw new EngineFault(
          issue(error.code, {
            ...error,
            path: [...path, ...error.path],
            context: { ...error.context, at },
          }),
        )
      }
      this.position = notice.turn[0].ticket.at
      this.steps++
      this.inputs.consume(this.position)
      if (report.waiting[0]?.reason !== 'budget') {
        this.request = undefined
        if (!report.stopped) this.closeInterval()
      }
      if (this.retained <= capacity / 2) this.blocked = false
    } catch (error) {
      this.failed = true
      throw error
    }
  }

  checkpoint(execution: SavedTurnClock['execution']): SavedTurnClock {
    if (!this.control || !this.lane) fail('unsupported')
    if (this.failed) fail('failed')
    const { source, scale } = this.policy
    return {
      world: take(this.control.snapshot()),
      clock: this.name,
      bounded: this.bounded,
      time: { source, scale },
      execution,
      timing: {
        ...this.save(),
        discarded: 0,
        position: this.position,
        through: this.through,
        seq: this.seq,
        blocked: this.blocked,
        reason: this.reason,
      },
      inputs: this.inputs.save(),
      initial: this.lane.initial,
    }
  }

  restore(
    saved: SavedTurnClock,
    execution: SavedTurnClock['execution'],
    generations: ReadonlyMap<string, Scope>,
  ) {
    const { lane, control } = this
    const { source, scale } = this.policy
    if (
      !lane ||
      !control?.saved ||
      !sameData(control.saved, saved.world) ||
      saved.clock !== this.name ||
      saved.bounded !== this.bounded ||
      !sameData(saved.time, { source, scale }) ||
      !sameData(saved.execution, execution)
    )
      fail('snapshot')
    const t = timingSchema.parse(saved.timing)
    const q = lane.request
    if (
      t.steps !== saved.world.tick ||
      t.position !== saved.world.at ||
      t.position > Math.max(0, t.through) ||
      t.through > t.elapsed ||
      t.seq !== (q?.seq ?? 0) ||
      t.through !== (q?.through ?? -1) ||
      (q && (q.channel !== undefined || Object.keys(q.cuts).length)) ||
      (q && !lane.done && (lane.position > q.through || (!t.steps && t.position !== 0))) ||
      (lane.done && !saved.world.stopped && t.elapsed !== Math.max(0, t.through))
    )
      fail('snapshot')

    const { through, seq, position, blocked, reason, ...clock } = t
    Object.assign(this, clock)
    this.through = through
    this.seq = seq
    this.position = position
    this.blocked = blocked
    this.reason = reason
    if (q && !lane.done) this.request = { clock: q.clock, seq, through, inputs: q.inputs, cuts: q.cuts }
    if (
      this.bounded
        ? this.retained > capacity ||
          (blocked ? this.retained <= capacity / 2 : this.retained === capacity)
        : blocked
    )
      fail('snapshot')
    const { sources, paused, stopped } = z
      .object({ sources: sourcesSchema, paused: z.array(z.string()), stopped: z.boolean() })
      .parse(saved.world.execution.state)
    if (stopped !== saved.world.stopped || !sameData(paused, lane.pauses)) fail('snapshot')
    for (const [name, binding] of Object.entries(sources)) {
      const updated = generations.get(scopeKey(binding.scope))
      if (updated && !sameData(lane.sources[name]?.scope, updated)) reject('generation')
    }
    const rebase = (s: Stamp) => {
      const scope = generations.get(scopeKey(s.scope))
      if (scope) return { ...s, scope }
      const key = Object.keys(sources).find(
        (k) => sameData(s.scope, sources[k].scope) && sameData(s.source, sources[k].source),
      )
      return key ? { ...s, scope: lane.sources[key].scope } : s
    }
    if (
      !sameData(
        Object.fromEntries(Object.entries(saved.initial).map(([k, v]) => [k, rebase(v)])),
        lane.initial,
      )
    )
      reject('generation')
    this.inputs.restore(saved.inputs, through, rebase)
  }
}
