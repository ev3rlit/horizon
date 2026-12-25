import { maxOrder, type Schedule } from './plan.js'
import { advanceFrequency, occurrences, phaseAt } from './frequency.js'
import { EngineFault, issue } from '../result.js'

export const maxTimers = 100000
export const maxWaits = 16384
export function tooManyTimers(through: number, phase: 'compile' | 'runtime', committed = false): never {
  throw new EngineFault(
    issue('schedule.limit', {
      kind: 'rejection',
      phase,
      context: { limit: maxTimers, through, committed },
      message: '한 번에 처리할 수 있는 타이머 한도를 초과했습니다.',
    }),
  )
}
export function tooManyWaits(): never {
  throw new EngineFault(
    issue('schedule.waitLimit', {
      kind: 'rejection',
      context: { limit: maxWaits },
      message: '동시 대기 한도를 초과했습니다.',
    }),
  )
}

/** Count a whole seek before changing state. Replaying the same clock range
 * in smaller increments is legal for a long-running interactive simulation. */
export function checkSchedule(timers: Schedule[], through: number, after = -1) {
  let remaining = maxTimers
  for (const { first, period, frequency } of timers) {
    if (first > through) continue
    if (frequency) remaining -= occurrences(frequency, through) - occurrences(frequency, after)
    else if (!period) remaining -= Number(first > after)
    else remaining -= Math.floor(through / period) - Math.floor(Math.max(0, after) / period)
    if (remaining < 0) tooManyTimers(through, 'compile')
  }
}

type Entry<T> = { due: number; rank: number; index: number } & (
  { timer: Schedule; phase: number } | { resume: T }
)
type TimerPosition = { due: number; origin?: number }
type ActiveTimer = Extract<Entry<never>, { timer: Schedule }>
export type ScheduledTimer = Readonly<TimerPosition & { rule: string }>
function position({ timer, due }: ActiveTimer): TimerPosition {
  return timer.frequency ? { due, origin: timer.origin } : { due }
}
function precedes(a: Entry<unknown>, b: Entry<unknown>) {
  return a.due < b.due || (a.due === b.due && a.rank < b.rank)
}

/** A min heap with stable ties. Recurring timers keep the order of their
 * declaration and reuse their entry. A wait resumes after all timers at that tick. */
export class Scheduler<T> {
  private readonly heap: Entry<T>[]
  private readonly alarms = new Map<number, Entry<T>[]>()
  private preflight: boolean
  // Suspended work follows every timer of the same instant.
  private rank = maxOrder
  private pending = 0
  /** Built by the first structural edit. A game without edits never needs it. */
  private rules?: Map<string, ActiveTimer>

  constructor(timers: Schedule[]) {
    // One-shot declarations below the budget can never overflow on
    // their own. Re-checking every idle alarm on each clock step would
    // make sparse updates depend on the total number of ECS rows.
    this.preflight = timers.length > maxTimers || timers.some((timer) => timer.period > 0)
    this.heap = timers.map((timer, index) => {
      const entry = {
        timer,
        due: timer.first,
        rank: timer.action.order,
        index,
        phase: timer.frequency ? phaseAt(timer.frequency, timer.first - timer.origin!) : 0,
      }
      if (timer.deadline !== undefined) {
        const group = this.alarms.get(timer.deadline)
        if (group) group.push(entry)
        else this.alarms.set(timer.deadline, [entry])
      }
      return entry
    })
    for (let i = (timers.length >> 1) - 1; i >= 0; i--) this.sift(i)
  }

  /** An independent copy of the timers. Suspended work stays with the original. */
  copyTimers() {
    const copy = new Scheduler<T>([])
    copy.preflight = this.preflight
    copy.rank = this.rank
    for (const entry of this.heap) {
      if (!('timer' in entry)) continue
      const next = { ...entry, index: copy.heap.length }
      copy.rise(next)
      const { deadline } = next.timer
      if (deadline === undefined) continue
      const group = copy.alarms.get(deadline)
      if (group) group.push(next)
      else copy.alarms.set(deadline, [next])
    }
    return copy
  }
  private entryOf(rule: string) {
    if (!this.rules) {
      this.rules = new Map()
      for (const entry of this.heap) if ('timer' in entry) this.rules.set(entry.timer.action.id, entry)
    }
    return this.rules.get(rule)
  }
  /** Follow a rule that was compiled again. Its position is kept. */
  rebind(timer: Schedule) {
    const entry = this.entryOf(timer.action.id)
    if (!entry) return
    const { first, origin } = entry.timer
    entry.timer = { ...timer, first, ...(timer.frequency && { origin }) }
  }
  /** Arm a timer of a rule that starts now. */
  add(timer: Schedule, now: number) {
    this.entryOf(timer.action.id)
    const due = timer.deadline === undefined ? now + timer.first : Infinity
    const entry: ActiveTimer = {
      timer: { ...timer, first: due, ...(timer.frequency && { origin: now }) },
      due,
      rank: timer.action.order,
      index: this.heap.length,
      phase: timer.frequency ? phaseAt(timer.frequency, timer.first) : 0,
    }
    this.rules!.set(timer.action.id, entry)
    if (timer.deadline !== undefined) {
      const group = this.alarms.get(timer.deadline)
      if (group) group.push(entry)
      else this.alarms.set(timer.deadline, [entry])
    }
    this.preflight ||= timer.period > 0 || this.heap.length >= maxTimers
    this.rise(entry)
  }
  remove(rule: string) {
    const entry = this.entryOf(rule)
    if (!entry) return
    this.rules!.delete(rule)
    const { deadline } = entry.timer
    if (deadline !== undefined) {
      const rest = this.alarms.get(deadline)!.filter((item) => item !== entry)
      if (rest.length) this.alarms.set(deadline, rest)
      else this.alarms.delete(deadline)
    }
    const last = this.heap.pop()!
    if (last === entry) return
    last.index = entry.index
    this.heap[last.index] = last
    this.rise(last)
    this.sift(last.index)
  }

  get due() {
    return this.heap[0]?.due ?? Infinity
  }
  get waiting() {
    return this.pending
  }
  get timerDue() {
    return this.heap.length > 0 && 'timer' in this.heap[0]
  }
  /** Keep even idle entries in the heap, out of the serialised state. A
   * replacement neither grows the queue nor changes its declaration rank. */
  arm(slot: number, value: number, now: number, retain = false) {
    for (const entry of this.alarms.get(slot)!) {
      if (retain && value === now && entry.due === now) continue
      const due = value > now ? value : Infinity
      const before = entry.due
      if (before === due) continue
      entry.due = due
      if (due < before) this.rise(entry)
      else this.sift(entry.index)
    }
  }
  timers() {
    const due = new Map<string, TimerPosition>()
    for (const entry of this.heap)
      if ('timer' in entry && entry.due !== Infinity) due.set(entry.timer.action.id, position(entry))
    return due
  }
  queue(): ScheduledTimer[] {
    return this.heap
      .filter((entry): entry is ActiveTimer => 'timer' in entry && entry.due !== Infinity)
      .sort((a, b) => a.due - b.due || a.rank - b.rank)
      .map((entry) => ({ rule: entry.timer.action.id, ...position(entry) }))
  }
  waits() {
    if (!this.pending) return []
    return this.heap
      .filter((entry) => 'resume' in entry)
      .sort((a, b) => a.rank - b.rank)
      .map(({ due, resume }) => ({ due, resume }))
  }
  check(through: number) {
    if (this.preflight) this.budget(0, through, maxTimers)
  }

  private budget(index: number, through: number, limit: number): number {
    // Children are never earlier than their parent. Skip a whole idle
    // subtree, including when fixed and replaceable timers share a heap.
    const entry = this.heap[index]
    if (!entry || entry.due > through) return limit
    // A dynamic alarm can be cancelled before its nominal deadline.
    if ('timer' in entry && entry.timer.deadline === undefined) {
      const { frequency, origin, period } = entry.timer
      if (frequency)
        limit -=
          occurrences(frequency, through - origin!) - occurrences(frequency, entry.due - origin! - 1)
      else limit -= 1 + (period ? Math.floor((through - entry.due) / period) : 0)
      if (limit < 0) tooManyTimers(through, 'runtime')
    }
    const left = index * 2 + 1
    if (left >= this.heap.length) return limit
    limit = this.budget(left, through, limit)
    return this.budget(left + 1, through, limit)
  }

  private sift(index: number) {
    const heap = this.heap,
      entry = heap[index]
    while (index * 2 + 1 < heap.length) {
      let child = index * 2 + 1
      if (child + 1 < heap.length && precedes(heap[child + 1], heap[child])) child++
      if (precedes(entry, heap[child])) break
      heap[index] = heap[child]
      heap[index].index = index
      index = child
    }
    heap[index] = entry
    entry.index = index
  }

  defer(due: number, resume: T) {
    if (this.pending >= maxWaits) tooManyWaits()
    this.pending++
    this.rise({ due, rank: this.rank++, resume, index: this.heap.length })
  }

  private rise(entry: Entry<T>) {
    let index = entry.index
    while (index > 0) {
      const parent = (index - 1) >> 1
      if (precedes(this.heap[parent], entry)) break
      this.heap[index] = this.heap[parent]
      this.heap[index].index = index
      index = parent
    }
    this.heap[index] = entry
    entry.index = index
  }

  /** Only the failing group's siblings are resumed here. Unrelated work at
   * the same tick retains its place, even across a second advanceTo call. */
  collect(due: number, matches: (resume: T) => boolean) {
    if (this.due !== due || !this.pending) return []
    const dueNow = this.heap
      .filter((e) => 'resume' in e && e.due === due && matches(e.resume))
      .sort((a, b) => a.rank - b.rank)
    const resumes = dueNow.flatMap((e) => ('resume' in e ? [e.resume] : []))
    if (resumes.length) {
      const selected = new Set(resumes)
      this.cancel((item) => selected.has(item))
    }
    return resumes
  }

  cancel(matches: (resume: T) => boolean) {
    if (!this.pending) return
    let size = 0
    for (const entry of this.heap) {
      if ('resume' in entry && matches(entry.resume)) this.pending--
      else {
        entry.index = size
        this.heap[size++] = entry
      }
    }
    if (size === this.heap.length) return
    this.heap.length = size
    for (let i = (size >> 1) - 1; i >= 0; i--) this.sift(i)
  }

  take() {
    const first = this.heap[0]
    if ('timer' in first && first.timer.deadline !== undefined) {
      first.due = Infinity
      this.sift(0)
    } else if ('timer' in first && first.timer.period) {
      const rate = first.timer.frequency
      if (rate) advanceFrequency(first, rate)
      else first.due += first.timer.period
      this.sift(0)
    } else {
      const last = this.heap.pop()!
      if (this.heap.length) {
        this.heap[0] = last
        this.sift(0)
      }
      if ('resume' in first) this.pending--
      else this.rules?.delete(first.timer.action.id)
    }
    return 'timer' in first ? first.timer.action : first.resume
  }
}
