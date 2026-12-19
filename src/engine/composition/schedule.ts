import type { Schedule } from './plan.js'
import { occurrences, phaseAt } from './frequency.js'
import { EngineFault, issue } from '../result.js'

const maxTimers = 100000
export const maxWaits = 16384
function tooManyTimers(through: number, phase: 'compile' | 'runtime'): never {
  throw new EngineFault(
    issue('schedule.limit', {
      kind: 'rejection',
      phase,
      context: { limit: maxTimers, through, committed: false },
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

type Entry<T> = { due: number; rank: number } & ({ timer: Schedule; phase: number } | { resume: T })
type TimerPosition = { due: number; origin?: number }
function precedes(a: Entry<unknown>, b: Entry<unknown>) {
  return a.due < b.due || (a.due === b.due && a.rank < b.rank)
}

/** A min heap with stable ties. Recurring timers retain their declaration
 * rank and reuse their entry. A wait resumes after all timers at that tick. */
export class Scheduler<T> {
  private readonly heap: Entry<T>[]
  private rank: number
  private pending = 0

  constructor(timers: Schedule[]) {
    this.heap = timers.map((timer, rank) => ({
      timer,
      due: timer.first,
      rank,
      phase: timer.frequency ? phaseAt(timer.frequency, timer.first - timer.origin!) : 0,
    }))
    this.rank = timers.length
    for (let i = (timers.length >> 1) - 1; i >= 0; i--) this.sift(i)
  }

  get due() {
    return this.heap[0]?.due ?? Infinity
  }
  get waiting() {
    return this.pending
  }
  timers() {
    const due = new Map<string, TimerPosition>()
    for (const entry of this.heap)
      if ('timer' in entry)
        due.set(entry.timer.action.id, {
          due: entry.due,
          ...(entry.timer.frequency && { origin: entry.timer.origin }),
        })
    return due
  }
  waits() {
    return this.heap
      .filter((entry) => 'resume' in entry)
      .sort((a, b) => a.rank - b.rank)
      .map(({ due, resume }) => ({ due, resume }))
  }
  check(through: number) {
    let limit = maxTimers
    for (const entry of this.heap) {
      if (!('timer' in entry) || entry.due > through) continue
      const { frequency, origin, period } = entry.timer
      if (frequency)
        limit -=
          occurrences(frequency, through - origin!) - occurrences(frequency, entry.due - origin! - 1)
      else limit -= 1 + (period ? Math.floor((through - entry.due) / period) : 0)
      if (limit < 0) tooManyTimers(through, 'runtime')
    }
  }

  private sift(index: number) {
    const heap = this.heap,
      entry = heap[index]
    while (index * 2 + 1 < heap.length) {
      let child = index * 2 + 1
      if (child + 1 < heap.length && precedes(heap[child + 1], heap[child])) child++
      if (precedes(entry, heap[child])) break
      heap[index] = heap[child]
      index = child
    }
    heap[index] = entry
  }

  defer(due: number, resume: T) {
    if (this.pending >= maxWaits) tooManyWaits()
    this.pending++
    const entry = { due, rank: this.rank++, resume }
    let index = this.heap.length
    while (index > 0) {
      const parent = (index - 1) >> 1
      if (precedes(this.heap[parent], entry)) break
      this.heap[index] = this.heap[parent]
      index = parent
    }
    this.heap[index] = entry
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
      else this.heap[size++] = entry
    }
    if (size === this.heap.length) return
    this.heap.length = size
    for (let i = (size >> 1) - 1; i >= 0; i--) this.sift(i)
  }

  take() {
    const first = this.heap[0]
    if ('timer' in first && first.timer.period) {
      first.due += first.timer.period
      const rate = first.timer.frequency
      if (rate) {
        first.phase += rate.remainder
        if (first.phase >= rate.count) {
          first.phase -= rate.count
          first.due++
        }
      }
      this.sift(0)
    } else {
      const last = this.heap.pop()!
      if (this.heap.length) {
        this.heap[0] = last
        this.sift(0)
      }
      if ('resume' in first) this.pending--
    }
    return 'timer' in first ? first.timer.action : first.resume
  }
}
