import { z } from 'zod'
import { lastSimulationTick } from '../chrono/ticks.js'
import { checkTree, freeze, sameData } from '../declarations.js'
import type { ClockObservation } from '../execution/observation.js'
import { reject, stampSchema } from '../execution/schema.js'
import type { Stamp } from '../execution/types.js'
import { EngineFault, issue } from '../result.js'

const capacity = 256
const sourceKey = (s: Stamp) => JSON.stringify([s.scope.id, s.scope.generation, s.source, s.clock])
const identity = (s: Stamp) => JSON.stringify([sourceKey(s), s.revision])
const order = (a: Stamp, b: Stamp) => a.at - b.at || a.revision - b.revision
const stamps = z.array(stampSchema)

export const savedInputs = z.strictObject({
  open: stamps,
  unread: stamps,
  recent: stamps.max(capacity),
  watermarks: stamps,
  blocked: z.boolean(),
})

export type InputState = Readonly<{
  open: readonly Stamp[]
  unread: readonly Stamp[]
  recent: readonly Stamp[]
  watermarks: readonly Stamp[]
  blocked: boolean
}>

// Stamp identities exclude time and body. The host atomically associates the
// immutable command body with a newly accepted identity outside Execution.
export class ScheduledInputs {
  private open: Stamp[] = []
  private unread: Stamp[] = []
  private recent: Stamp[] = []
  private watermarks = new Map<string, Stamp>()
  blocked = false

  constructor(
    private readonly clock: string,
    private readonly bounded: boolean,
    private readonly lane?: ClockObservation,
  ) {}

  get queued() {
    return this.open.length
  }
  get outstanding() {
    return this.open.length + this.unread.length
  }
  get next() {
    return this.lane?.nextOpen(this.open)
  }
  remaining(elapsed: number) {
    return this.lane?.remaining(elapsed, this.open) ?? null
  }

  enqueue(batch: readonly Stamp[], through: number, initial = false) {
    checkTree(batch)
    const items = freeze(stamps.parse(batch))
    const seen = new Map([...this.open, ...this.unread, ...this.recent].map((s) => [identity(s), s]))
    const additions: Stamp[] = []
    const receipt = items.map((input) => {
      if (input.clock !== this.clock || (this.lane && !this.lane.accepts(input))) reject('source')
      if (input.at > lastSimulationTick || (!initial && input.at === 0)) reject('clock')
      const id = identity(input)
      const prior = seen.get(id)
      if (prior) {
        if (!sameData(prior, input)) reject('revision')
        return 'duplicate' as const
      }
      if (input.at <= through) reject('lateInput')
      seen.set(id, input)
      additions.push(input)
      return 'accepted' as const
    })
    if (!additions.length) return freeze(receipt)
    if (this.bounded && (this.blocked || this.outstanding + additions.length > capacity))
      throw new EngineFault(
        issue('world.inputPressure', {
          kind: 'rejection',
          context: { pending: this.outstanding, requested: additions.length, capacity },
        }),
      )
    const next = [...this.open, ...additions].sort(order)
    const last = new Map(this.watermarks)
    for (const s of next) {
      const key = sourceKey(s),
        prior = last.get(key)
      if (prior && (prior.revision >= s.revision || prior.at > s.at)) reject('revision')
      last.set(key, s)
    }
    this.open = next
    if (this.bounded && this.outstanding === capacity) this.blocked = true
    return freeze(receipt)
  }

  through(at: number) {
    let end = 0
    while (end < this.open.length && this.open[end].at <= at) end++
    return this.open.slice(0, end)
  }

  close(items: readonly Stamp[]) {
    this.open.splice(0, items.length)
    for (const s of items) {
      this.unread.push(s)
      this.watermarks.set(sourceKey(s), s)
    }
  }

  consume(position: number) {
    if (!this.unread.length) return
    this.unread = this.unread.filter((s) => {
      if (!(this.lane?.consumed(s) ?? s.at <= position)) return true
      this.recent.push(s)
      return false
    })
    if (this.recent.length > capacity) this.recent.splice(0, this.recent.length - capacity)
    if (this.outstanding <= capacity / 2) this.blocked = false
  }

  save(): InputState {
    return {
      open: [...this.open],
      unread: [...this.unread],
      recent: [...this.recent],
      watermarks: [...this.watermarks.values()],
      blocked: this.blocked,
    }
  }

  restore(saved: InputState, through: number, rebase: (s: Stamp) => Stamp) {
    const state = savedInputs.parse(saved)
    const map = (stamp: Stamp) => {
      const s = freeze(rebase(stamp))
      if (s.clock !== this.clock || !this.lane?.accepts(s) || s.at > lastSimulationTick) reject('source')
      return s
    }
    this.watermarks = new Map(
      state.watermarks.map((item) => {
        const s = map(item)
        if (s.at > through) reject('snapshot')
        return [sourceKey(s), s]
      }),
    )
    const seen = new Set<string>()
    const closed = (s: Stamp) => {
      const key = identity(s),
        last = this.watermarks.get(sourceKey(s))
      if (!last || last.revision < s.revision || last.at < s.at || seen.has(key)) reject('snapshot')
      seen.add(key)
      return s
    }
    this.unread = state.unread.map(map).map(closed)
    this.recent = state.recent.map(map).map(closed)
    const open = state.open.map(map)
    this.enqueue(open, through, true)
    if (
      !sameData(this.open, open) ||
      (this.bounded
        ? this.outstanding > capacity ||
          (state.blocked ? this.outstanding <= capacity / 2 : this.outstanding === capacity)
        : state.blocked)
    )
      reject('snapshot')
    this.blocked = state.blocked
  }
}
