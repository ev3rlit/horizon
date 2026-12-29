import { z } from 'zod'
import type { WorldRuntime } from '../worlds/runtime.js'
import { releaseOnce } from '../subscription.js'
import { asIssue } from '../result.js'
import { ensure } from './branch.js'

const policy = z.strictObject({
  source: z.enum(['virtual', 'realtime']).default('virtual'),
  reserved: z.int().positive().default(1),
  saturation: z.int().positive().default(2),
  recovery: z.int().positive().default(3),
  capacity: z.int().positive().default(256),
})
type Clock = Pick<WorldRuntime, 'advance'>
type Request = {
  /** Submit one prepared slice synchronously. GPU completion stays with the device owner. */
  submit: () => void
  release: () => void
  /** Last sample on which this request can be submitted. */
  through?: number
}
type Job = Request & { queued: number }
type Lane = { id: string; clock: Clock; visible: boolean; job?: Job }

/** Reserve the interactive clock before funding independent world runtimes and preview submissions.
 * A sample is one host call. Hidden previews retain their newest job without pausing their world. */
export function createAuthoringSchedule(foreground: Clock, options: z.input<typeof policy> = {}) {
  const limits = policy.parse(options)
  const lanes = new Map<string, Lane>()
  let sample = 0,
    paused = false,
    saturated = 0,
    slack = 0,
    closed = false,
    running = false
  let cursor: string | undefined
  const counts = {
    submitted: 0,
    cancelled: 0,
    superseded: 0,
    expired: 0,
    released: 0,
    held: 0,
    releaseFailures: 0,
  }
  const finish = (lane: Lane, reason: 'cancelled' | 'superseded' | 'expired') => {
    const job = lane.job
    if (!job) return
    delete lane.job
    counts[reason]++
    job.release()
  }
  function attach(id: string, clock: Clock) {
    ensure(!closed && id.length && !lanes.has(id) && lanes.size < limits.capacity, 'lane')
    ensure(
      clock !== foreground && ![...lanes.values()].some((item) => item.clock === clock),
      'sharedClock',
    )
    const lane: Lane = { id, clock, visible: true }
    lanes.set(id, lane)
    function live() {
      ensure(lanes.get(id) === lane, 'closed')
    }
    return {
      visible(value: boolean) {
        live()
        lane.visible = value
      },
      preview(request: Request) {
        live()
        if (request.through !== undefined)
          ensure(Number.isSafeInteger(request.through) && request.through >= sample, 'deadline')
        const release = request.release
        const job = {
          ...request,
          queued: sample,
          release: releaseOnce(() => {
            try {
              release()
              counts.released++
            } catch {
              counts.releaseFailures++
            }
          }),
        }
        const old = lane.job
        lane.job = job
        if (old) {
          counts.superseded++
          old.release()
        }
        return () => {
          if (lane.job === job) finish(lane, 'cancelled')
        }
      },
      close: releaseOnce(() => {
        lanes.delete(id)
        finish(lane, 'cancelled')
      }),
    }
  }
  function advance(seconds: number, background: number, foregroundSteps = limits.reserved) {
    ensure(!closed && !running, 'closed')
    ensure(
      Number.isSafeInteger(foregroundSteps) &&
        foregroundSteps >= limits.reserved &&
        Number.isSafeInteger(background) &&
        background >= 0,
      'budget',
    )
    running = true
    try {
      const failures = foreground.advance(seconds, limits.source, { maxSteps: foregroundSteps })
      sample++
      saturated = background ? 0 : saturated + 1
      slack = background ? slack + 1 : 0
      if (saturated >= limits.saturation) paused = true
      if (slack >= limits.recovery) paused = false
      if (paused) counts.held++
      const all = [...lanes.values()]
      const start = all.findIndex((l) => l.id === cursor) + 1
      const order = [...all.slice(start), ...all.slice(0, start)]
      const completed: { owner: string; delay: number }[] = []
      let left = paused ? 0 : background
      for (const lane of order) {
        const job = lane.job
        if (!job) continue
        if (job.through !== undefined && job.through < sample) {
          finish(lane, 'expired')
          continue
        }
        if (!left || !lane.visible) continue
        delete lane.job
        left--
        cursor = lane.id
        try {
          job.submit()
          completed.push({ owner: lane.id, delay: sample - job.queued })
          counts.submitted++
        } catch (error) {
          failures.push(asIssue(error, 'runtime', 'authoring.submission'))
        } finally {
          job.release()
        }
      }
      // Every active host receives elapsed time once, including on zero-budget samples.
      // Its own Execution policy owns catch-up and pause semantics.
      const divisor = Math.max(1, order.length)
      const share = Math.floor(left / divisor),
        extra = left % divisor
      order.forEach((lane, i) => {
        if (lanes.get(lane.id) !== lane) return
        const maxSteps = share + (i < extra ? 1 : 0)
        if (i < extra && !completed.length) cursor = lane.id
        try {
          failures.push(...lane.clock.advance(seconds, limits.source, { maxSteps }))
        } catch (error) {
          failures.push(asIssue(error, 'runtime', 'authoring.background'))
        }
      })
      return { sample, paused, completed, failures }
    } finally {
      running = false
    }
  }
  return {
    attach,
    advance,
    stats: () => ({
      ...counts,
      sample,
      paused,
      lanes: lanes.size,
      pending: [...lanes.values()].filter((l) => l.job).length,
    }),
    close() {
      if (closed) return
      closed = true
      const all = [...lanes.values()]
      lanes.clear()
      for (const lane of all) finish(lane, 'cancelled')
    },
  }
}
