import { z } from 'zod'
import { lastSimulationTick } from '../chrono/ticks.js'
import { checkTree, freeze, sameData } from '../declarations.js'
import { id } from '../identifier.js'
import { deny } from '../network/actions.js'
import { attempt, type EngineIssue, type Result } from '../result.js'
import { readWorldClock } from '../worlds/capture.js'
import { deadline } from '../worlds/clock.js'
import type { WorldHandle, WorldRuntime } from '../worlds/runtime.js'
import { budgetSchema, type FrameBudget } from '../worlds/scheduler.js'

type Source = 'virtual' | 'realtime'
export type TimeSample = Readonly<{
  source: Source
  seq: number
  atUs: number
  pause?: readonly string[]
  resume?: readonly string[]
}>

export type TimeReport = Readonly<{
  source: Source
  seq: number
  atUs: number
  rooms: readonly Readonly<{
    roomId: string
    elapsedUs: number
    positionUs: number
    steps: number
    paused: boolean
    halted: boolean
    failure?: EngineIssue
    failedAtUs?: number
  }>[]
  failures: readonly EngineIssue[]
}>

export type FundingRecord = Readonly<{ sample?: TimeSample; limits: FrameBudget; result: TimeReport }>

export const sampleSchema = z.strictObject({
  source: z.enum(['virtual', 'realtime']),
  seq: z.int().positive(),
  atUs: z.int().nonnegative(),
  pause: z.array(id).optional(),
  resume: z.array(id).optional(),
})
type Sample = z.output<typeof sampleSchema>
const assigned = new WeakSet<object>()

// Omitted and empty lists have the same meaning on retry. Keep the original
// shape in both the memory history and the durable receipt.
export function sameSample(a: Sample, b: Sample) {
  const normalized = (s: Sample) => ({ pause: [], resume: [], ...s })
  return sameData(normalized(a), normalized(b))
}

// Both automatic drivers must reject a lossy delta before the scheduler can
// fund any member or consume the sample number.
export function fundingSeconds(delta: number) {
  const seconds = delta / 1e6
  if (delta > lastSimulationTick || Math.round(seconds * 1e6) !== delta) deny('hosting.time')
  return seconds
}

// Find the first rounded deadline strictly after the receipt. Estimate
// within one second, then account for a boundary rounded down to this tick.
export function stepAfter(us: number, hz: number) {
  const n = Math.floor(us / 1e6) * hz + Math.floor(((us % 1e6) * hz) / 1e6)
  return deadline(n + 1, hz) <= us ? n + 2 : n + 1
}

/** Drive all rooms on one private scheduler from a single monotonic time source. */
export function createTime<T>(
  live: WorldRuntime<T>,
  handles: readonly WorldHandle[],
  source: Source,
  nowUs: () => number,
  history?: FundingRecord[],
) {
  const rooms = new Map(handles.map((handle) => [handle.id, handle]))
  const activeHandles = live.list()
  if (
    assigned.has(live) ||
    !rooms.size ||
    rooms.size !== handles.length ||
    rooms.size !== activeHandles.length ||
    activeHandles.some((handle) => rooms.get(handle.id) !== handle)
  )
    deny('hosting.owner')
  for (const handle of handles) {
    const { status, policy, execution, elapsed, steps } = readWorldClock(live, handle)
    if (policy.source !== source || (source !== 'virtual' && source !== 'realtime'))
      deny('hosting.driver')
    if (
      status !== 'running' ||
      elapsed ||
      steps ||
      policy.mode !== 'fixed' ||
      policy.scale !== 1 ||
      execution.visibility !== 'always' ||
      execution.catchUp !== 'carry'
    )
      deny('hosting.unsupported')
  }
  const failed = new Map<string, EngineIssue>()
  let latest: { input: Sample; result: TimeReport } | undefined
  let atUs = readTime()
  let busy = false
  let halted = false
  assigned.add(live)

  function readTime() {
    const us = nowUs()
    if (!Number.isSafeInteger(us) || us < 0) deny('hosting.time')
    return us
  }

  function run<R>(action: () => R) {
    if (busy) deny('hosting.busy')
    if (!rooms.size) deny('hosting.closed')
    busy = true
    try {
      return action()
    } finally {
      busy = false
    }
  }

  function active(roomId: string, paused = false) {
    const handle = rooms.get(roomId) ?? deny('hosting.owner')
    const clock = readWorldClock(live, handle)
    if (halted || clock.status === 'failed') deny('hosting.halted')
    if (clock.status !== (paused ? 'paused' : 'running')) deny('hosting.paused')
    return clock
  }

  function report(seq: number, failures: EngineIssue[]): TimeReport {
    return freeze({
      source,
      seq,
      atUs,
      failures,
      rooms: Array.from(rooms, ([roomId, handle]) => {
        const clock = readWorldClock(live, handle)
        const failure = failed.get(roomId)
        return {
          roomId,
          elapsedUs: clock.elapsed,
          positionUs: clock.position,
          steps: clock.steps,
          paused: clock.status === 'paused',
          halted: halted || clock.status === 'failed',
          ...(failure && { failure, failedAtUs: deadline(clock.steps + 1, clock.policy.hz) }),
        }
      }),
    })
  }

  function advance(input: TimeSample | undefined, limits: FrameBudget) {
    if (halted) deny('hosting.halted')
    checkTree(limits)
    const budget = budgetSchema.parse(limits)
    const previous = latest?.input.seq ?? 0
    const changes = new Map<string, 'pause' | 'resume'>()
    let sample: Sample | undefined
    if (input !== undefined) {
      checkTree(input)
      sample = sampleSchema.parse(input)
      if (sample.source !== source) deny('hosting.driver')
      if (sample.seq < previous) deny('hosting.expired')
      if (latest && sample.seq === previous) {
        if (!sameSample(latest.input, sample)) deny('hosting.conflict')
        return latest.result
      }
      if (sample.seq !== previous + 1) deny('hosting.order')
      if (sample.atUs < atUs) deny('hosting.time')
      for (const op of ['pause', 'resume'] as const) {
        for (const roomId of sample[op] ?? []) {
          if (changes.has(roomId)) deny('hosting.conflict')
          active(roomId, op === 'resume')
          changes.set(roomId, op)
        }
      }
    }
    const end = sample?.atUs ?? atUs
    const delta = end - atUs
    const seconds = fundingSeconds(delta)
    // Validate every room before funding any room, even with no turn budget.
    for (const handle of rooms.values()) {
      const clock = readWorldClock(live, handle)
      if (clock.status === 'running' && clock.elapsed + delta > lastSimulationTick) deny('hosting.time')
    }
    try {
      const failures = live.advance(seconds, source, budget)
      for (const failure of failures) {
        const roomId = failure.context.id
        if (typeof roomId === 'string' && !failed.has(roomId)) failed.set(roomId, failure)
      }
      for (const [roomId, op] of changes) {
        const handle = rooms.get(roomId)!
        if (readWorldClock(live, handle).status !== 'failed') live[op](handle)
      }
      atUs = end
      const result = report(sample?.seq ?? previous, failures)
      // The schemas already detached the inputs before any game callback.
      // Retain those copies only after a new funding or drain succeeds.
      history?.push(freeze({ ...(sample && { sample }), limits: budget, result }))
      if (sample) latest = { input: sample, result }
      return result
    } catch (error) {
      // Unknown progress after a scheduler fault must never be funded twice.
      halted = true
      throw error
    }
  }

  return Object.freeze({
    sample: (input: TimeSample, limits: FrameBudget = {}): Result<TimeReport> =>
      attempt(() =>
        run(() => {
          if (input === undefined) deny('hosting.invalid')
          return advance(input, limits)
        }),
      ),
    drain: (limits: FrameBudget = {}): Result<TimeReport> =>
      attempt(() => run(() => advance(undefined, limits))),
    inspect: (): Result<TimeReport> => attempt(() => run(() => report(latest?.input.seq ?? 0, []))),
    stamp: (roomId: string) =>
      run(() => {
        const { elapsed, policy } = active(roomId)
        const receivedUs = elapsed + Math.max(0, readTime() - atUs)
        if (receivedUs > lastSimulationTick) deny('hosting.time')
        const step = stepAfter(receivedUs, policy.hz)
        if (deadline(step, policy.hz) > lastSimulationTick) deny('hosting.time')
        return Object.freeze({ step, receivedUs })
      }),
    check: (roomId: string, step: number) =>
      run(() => {
        const { steps, elapsed, policy } = active(roomId)
        if (step <= steps || deadline(step, policy.hz) <= elapsed) deny('hosting.lateInput')
      }),
    assertIdle() {
      if (busy) deny('hosting.busy')
    },
    release(roomId: string) {
      if (busy) deny('hosting.busy')
      rooms.delete(roomId)
      failed.delete(roomId)
    },
  })
}
