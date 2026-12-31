import { fail } from '../ir/fault'

export type BudgetSample = Readonly<{
  /** Previous measured main pass, or its conservative completion delay without a timer. */
  mainMs?: number
  pending: number
  timer: boolean
  jobMs?: number
  targetMs?: number
}>

// Record the decision at submission. Inspecting a later timer sample cannot
// explain why an earlier frame did or did not start a capture.
export function admission({ mainMs, pending, timer, jobMs = 0.25, targetMs = 2 }: BudgetSample) {
  const denied = (reason: 'unmeasured' | 'invalid' | 'queue' | 'disabled') =>
    ({ allowed: 0, availableMs: 0, mainMs, jobMs, timer, reason }) as const
  if (mainMs === undefined) return denied('unmeasured')
  if (
    !Number.isFinite(mainMs) ||
    mainMs < 0 ||
    !Number.isInteger(pending) ||
    pending < 0 ||
    !Number.isFinite(jobMs) ||
    jobMs <= 0 ||
    !Number.isFinite(targetMs) ||
    targetMs < 0
  )
    return denied('invalid')
  if (pending >= 2) return denied('queue')
  if (targetMs === 0) return denied('disabled')
  const availableMs = Math.max(0, Math.min(targetMs, 14 - mainMs))
  const allowed = Math.min(timer ? Number.MAX_SAFE_INTEGER : 1, Math.floor(availableMs / jobMs))
  return {
    allowed,
    availableMs,
    mainMs,
    jobMs,
    timer,
    reason: allowed ? 'ready' : availableMs === 0 ? 'foreground' : 'estimate',
  } as const
}

/** Admits background units only after a main submission has completed. */
export function allowance(sample: BudgetSample): number {
  return admission(sample).allowed
}

const sampleCount = 60
/** Stores valid delayed samples for one device and homogeneous job class. */
export function costWindow() {
  const samples: number[] = []
  let cursor = 0
  function observe(ms: number) {
    if (!Number.isFinite(ms) || ms < 0) return false
    samples[cursor] = ms
    cursor = (cursor + 1) % sampleCount
    return true
  }
  function p95() {
    return samples.slice().sort((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1]
  }
  return { observe, p95, count: () => samples.length }
}

/** A whole-frame query bounds the main pass but includes background work.
 * Keep those observations out of the foreground distribution. With only a
 * partial set of bounds use a completed fence once for one small job. A
 * delayed GPU reading never creates a second fence credit. */
export function foregroundCost() {
  const main = costWindow()
  const whole = costWindow()
  let delay: number | undefined
  let available = false
  const current = () => (main.count() ? main : whole)
  const measured = () => main.count() > 0 || whole.count() >= sampleCount
  return {
    observe(mainMs: number | null, totalMs: number) {
      if (!Number.isFinite(totalMs) || totalMs < 0) return false
      return mainMs === null ? whole.observe(totalMs) : main.observe(mainMs)
    },
    complete(ms: number) {
      delay = Number.isFinite(ms) && ms >= 0 ? ms : undefined
      available = delay !== undefined
    },
    submitted() {
      available = false
    },
    sample() {
      const timer = measured()
      const mainMs =
        delay === undefined ? undefined : timer ? current().p95() : available ? delay : undefined
      return { timer, mainMs }
    },
    count: () => current().count(),
    p95: () => current().p95(),
    delay: () => delay,
  }
}

/** Accounts physical allocations until the last owner releases them, including overlapping replacements. */
export function memoryBudget(limitBytes = 128 * 1024 * 1024) {
  if (!Number.isSafeInteger(limitBytes) || limitBytes < 0)
    fail('lighting.memory', ['lighting', 'limitBytes'], 'Invalid byte limit.')
  const allocations = new Map<object, { bytes: number; pins: number }>()
  let bytes = 0,
    peakBytes = 0,
    rejections = 0
  function claim(id: object, size: number) {
    const known = allocations.get(id)
    if (!Number.isSafeInteger(size) || size < 0 || (known && known.bytes !== size))
      fail('lighting.memory', ['lighting', 'bytes'], 'An allocation requires one stable byte size.')
    if (!known && bytes + size > limitBytes) {
      rejections++
      return
    }
    const entry = known ?? { bytes: size, pins: 0 }
    if (!known) {
      allocations.set(id, entry)
      bytes += size
      peakBytes = Math.max(peakBytes, bytes)
    }
    entry.pins++
    let released = false
    return () => {
      if (released) return
      released = true
      if (--entry.pins === 0) {
        bytes -= entry.bytes
        allocations.delete(id)
      }
    }
  }
  return {
    claim,
    stats: () => ({ limitBytes, bytes, peakBytes, rejections, allocations: allocations.size }),
  }
}

/** A first-use compile spike in one face must not disable every other job forever.
 * Expire the estimate after 30 measured foreground frames. The long-window p95 is
 * retained separately for diagnostics, including all overshoots. */
export function submitCost() {
  const samples = new Map<number, { at: number; window: ReturnType<typeof costWindow> }>()
  let frame = 0
  return {
    advance() {
      frame++
    },
    observe(part: number, ms: number) {
      let data = samples.get(part)
      if (!data || frame - data.at >= 30) data = { at: frame, window: costWindow() }
      if (data.window.observe(ms)) {
        data.at = frame
        samples.set(part, data)
      }
    },
    estimate(part: number) {
      const sample = samples.get(part)
      if (!sample || frame - sample.at >= 30) return 0.25
      return Math.max(0.25, sample.window.p95() ?? 0)
    },
  }
}
