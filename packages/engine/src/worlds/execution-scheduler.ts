import { z } from 'zod'
import { freeze } from '../declarations.js'
import { attempt, EngineFault, issue, type Result, type EngineIssue } from '../result.js'
import type { Notice, Stamp } from '../execution/types.js'
import { stampSchema } from '../execution/schema.js'
import { WorldClock } from './clock.js'
import { clockSchema, executionSchema, type WorldDefinition } from './definition.js'
import type { ExecutionWorld, WorldAdvance } from './execution.js'
import { schedule, type Scheduled, type FrameBudget } from './scheduler.js'

type Owner = Pick<ExecutionWorld<unknown>, 'read' | 'advance' | 'nextDue'>
const timeSchema = clockSchema.pick({ source: true, scale: true })

export type ScheduledExecution = Readonly<{
  world: Owner
  clock: string
  time?: { source?: 'realtime' | 'virtual'; scale?: number }
  execution?: WorldDefinition['execution']
  inputs?: readonly Stamp[]
}>
export type ExecutionScheduler = Readonly<{
  /** Fund the matching clocks and give each eligible world one complete logical turn per round. */
  advance(
    seconds: number,
    source?: 'virtual' | 'realtime',
    limits?: FrameBudget,
  ): Result<{
    failures: readonly EngineIssue[]
    notices: readonly Notice[]
  }>
  /** Set visibility without changing the world's own pause state. */
  setVisible(id: string, visible: boolean): Result<void>
  /** Inspect funded and committed microseconds, independently of wall time. */
  inspect(
    id: string,
  ): Result<
    Readonly<{ elapsed: number; position: number; steps: number; deferred: number; visible: boolean }>
  >
}>

function take<T>(input: Result<T>) {
  if (!input.ok) throw new EngineFault(input.error)
  return input.value
}
function fail(code: string): never {
  throw new EngineFault(issue('world.' + code, { kind: 'rejection' }))
}

// WorldClock owns funding, scale and fractional carry. Execution alone knows
// the next logical boundary, including nonuniform and event-only work.
class TurnClock extends WorldClock {
  private readonly tape: Stamp[]
  private cursor = 0
  private through = -1
  private seq = 0
  private request?: WorldAdvance
  private ready = false
  failed = false
  constructor(
    private readonly owner: Owner,
    private readonly name: string,
    entry: ScheduledExecution,
  ) {
    const time = timeSchema.parse(entry.time ?? {})
    super(clockSchema.parse({ ...time, mode: 'variable' }))
    if (time.source === 'manual') fail('unsupported')
    this.tape = z
      .array(stampSchema)
      .parse(entry.inputs ?? [])
      .sort((a, b) => a.at - b.at || a.revision - b.revision)
    if (this.tape.some((item) => item.clock !== name)) fail('unsupported')
  }
  override get due() {
    return this.ready && !this.failed
  }
  // Close input intervals without spending a turn. A bounded request that
  // was only partially drained must be finished with its original sequence.
  private fund(): boolean {
    if (this.request) {
      this.ready = take(this.owner.nextDue(this.name)) !== null
      return this.ready
    }
    if (this.elapsed === this.through) return true
    let end = this.cursor
    while (end < this.tape.length && this.tape[end].at <= this.elapsed) end++
    const q = {
      clock: this.name,
      through: this.elapsed,
      seq: this.seq + 1,
      inputs: this.tape.slice(this.cursor, end),
      cuts: {},
    }
    const result = take(this.owner.advance({ ...q, maxTurns: 0 }))
    if (result.waiting[0]?.reason === 'paused') return false
    this.through = this.elapsed
    this.cursor = end
    this.seq = q.seq
    if (result.waiting[0]?.reason === 'budget') {
      this.request = q
      this.ready = true
    }
    return true
  }
  override add(delta: number) {
    const { elapsed, fraction, submicro } = this
    super.add(delta)
    let funded = false
    try {
      funded = this.fund()
    } finally {
      if (!funded) {
        this.elapsed = elapsed
        this.fraction = fraction
        this.submicro = submicro
      }
    }
  }
  run(notices: Notice[]) {
    try {
      const report = take(this.owner.advance({ ...this.request!, maxTurns: 1 }))
      const notice = report.notices[0]
      if (!notice) fail('incomplete')
      notices.push(notice)
      if (notice.receipt.status === 'failed') throw new EngineFault(notice.receipt.error)
      this.position = notice.turn[0].ticket.at
      this.steps++
      if (report.waiting[0]?.reason !== 'budget') {
        this.ready = false
        this.request = undefined
        if (!report.stopped) this.fund()
      }
    } catch (error) {
      this.failed = true
      throw error
    }
  }
}

/** Share the existing round-robin world budget across fresh execution owners.
 * Each supplied clock is driven exclusively here. Discarding unresolved turns is unsupported. */
export function createExecutionScheduler(
  entries: readonly ScheduledExecution[],
  now: () => number = () => performance.now(),
): Result<ExecutionScheduler> {
  return attempt(
    () => {
      const jobs = new Map<string, Scheduled>()
      let notices: Notice[] = []
      let busy = false
      for (const [i, entry] of entries.entries()) {
        const { world } = entry
        const { scope: handle, tick, stopped } = world.read()
        if (jobs.has(handle.id) || tick || stopped) fail('owner')
        const execution = executionSchema.parse(entry.execution ?? {})
        if (execution.catchUp === 'discard') fail('unsupported')
        take(world.nextDue(entry.clock))
        const clock = new TurnClock(world, entry.clock, entry)
        jobs.set(handle.id, {
          handle,
          def: { source: ['worlds', i], spec: { execution } },
          clock,
          get status() {
            return clock.failed ? 'failed' : world.read().stopped ? 'stopped' : 'running'
          },
          tick: () => clock.run(notices),
        })
      }
      const byId = (id: string) => jobs.get(id)?.clock ?? fail('missing')
      const scheduler: ExecutionScheduler = {
        advance(seconds, source = 'virtual', limits = {}) {
          return attempt(() => {
            if (busy) fail('busy')
            busy = true
            try {
              const failures = schedule(jobs.values(), seconds, source, limits, now)
              return freeze({ failures, notices })
            } finally {
              busy = false
              notices = []
            }
          })
        },
        setVisible(id, visible) {
          return attempt(() => {
            if (busy) fail('busy')
            byId(id).visible = visible
          })
        },
        inspect(id) {
          return attempt(() => {
            const { elapsed, position, steps, deferred, visible } = byId(id)
            return freeze({ elapsed, position, steps, deferred, visible })
          })
        },
      }
      return Object.freeze(scheduler)
    },
    'compile',
    'world.scheduler',
  )
}
