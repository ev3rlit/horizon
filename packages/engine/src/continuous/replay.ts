/** Inspect recorded authoring incidents in a fresh prediction world. @module */
import { z } from 'zod'
import { freeze, sameData } from '../declarations.js'
import { eventValueSchema } from '../composition/schema.js'
import { asIssue } from '../result.js'
import { play, type WorldRecording, type WorldReplay } from '../worlds/replay.js'
import type { WorldHandle, WorldPlan, WorldRuntime, WorldSnapshot } from '../worlds/index.js'
import { ensure } from './branch.js'

type Sample = {
  snapshot: WorldSnapshot
  consumed: number
  emitted: number
}
type Input = WorldReplay['inputs'][number]
/** The input manifest survives deletion of the payload. It preserves occurrence order and timing. */
export type AuthoringRecording = Partial<WorldRecording> & {
  manifest: readonly Omit<Input, 'value'>[]
  samples: readonly Sample[]
}
export type ReplayVariation = { index: number } & (
  { omit: true } | { value: NonNullable<Input['value']> }
)

/** Capture a bounded fixed-step window. Sample after each step, before posting the next input. */
export function recordAuthoringReplay<T>(runtime: WorldRuntime<T>, world: WorldHandle, limit = 600) {
  ensure(Number.isSafeInteger(limit) && limit >= 1 && limit <= 4096, 'replayLimit')
  const start = runtime.profile(world)
  const first = runtime.inspect(world).steps
  const journal = runtime.record(world)
  const samples: Sample[] = []
  let closed = false
  return {
    sample() {
      ensure(
        !closed && samples.length < limit && runtime.inspect(world).steps === first + samples.length + 1,
        'replaySample',
      )
      const { accepted, outputs } = runtime.profile(world)
      samples.push({
        snapshot: runtime.snapshot(world),
        consumed: accepted - start.accepted,
        emitted: outputs - start.outputs,
      })
    },
    finish(): AuthoringRecording {
      ensure(!closed && runtime.inspect(world).steps === first + samples.length, 'replayIncomplete')
      const tape = journal.finish()
      closed = true
      const manifest = tape.replay.inputs.map(({ value: _, ...rest }) => rest)
      return freeze({ ...tape, manifest, samples })
    },
    cancel() {
      closed = true
      journal.cancel()
    },
  }
}

function review(reason: string) {
  return { grade: 'review' as const, reason }
}

/** Replay only recorded input occurrences. Derived outputs are compared, never fed into the world. */
export function replayAuthoring(
  plan: WorldPlan,
  recording: AuthoringRecording,
  changes: readonly ReplayVariation[] = [],
) {
  const { initial, replay, requests, manifest, samples } = recording
  if (!initial) return review('snapshot')
  if (
    !replay ||
    !requests ||
    !manifest ||
    !samples ||
    samples.length !== replay.steps ||
    samples.length > 4096
  )
    return review('recording')
  const variants = new Map<number, ReplayVariation>()
  for (const v of changes) {
    ensure(
      Number.isSafeInteger(v.index) &&
        v.index >= 0 &&
        v.index < manifest.length &&
        !variants.has(v.index),
      'replayInput',
    )
    variants.set(v.index, v)
  }
  const inputs: Input[] = []
  const replacements: { index: number; step: number; event: string; action: 'omit' | 'replace' }[] = []
  let cursor = 0
  let firstChange: number | undefined
  for (const [index, header] of manifest.entries()) {
    const original = replay.inputs[cursor]
    const { value: _, ...meta } = original ?? {}
    const found = !!original && sameData(header, meta)
    if (found) cursor++
    const v = variants.get(index)
    if (v) {
      const omit = 'omit' in v && v.omit === true
      const step = initial.clock.steps + header.step + 1
      replacements.push({ index, step, event: header.event, action: omit ? 'omit' : 'replace' })
      if (omit) firstChange ??= step
      else {
        const value = eventValueSchema.parse('value' in v ? v.value : undefined)
        if (found && original.value !== undefined && !sameData(value, original.value))
          firstChange ??= step
        inputs.push({ ...header, value })
      }
    } else {
      if (!found || original.value === undefined) return review('input')
      inputs.push(original)
    }
  }
  if (cursor !== replay.inputs.length) return review('order')
  const isolated = plan.create()
  try {
    let difference: { step: number; reason: string } | undefined
    let last: WorldHandle | undefined
    const result = play(isolated, initial, { steps: replay.steps, inputs }, (world, step) => {
      last = world
      const current = isolated.snapshot(world)
      const sample = samples[step - 1]
      const profile = isolated.profile(world)
      const expected = sample.snapshot
      const reason =
        expected.clock.steps !== current.clock.steps ||
        expected.simulation.tick !== current.simulation.tick
          ? 'clock'
          : sample.consumed !== profile.accepted || !sameData(expected.inbox, current.inbox)
            ? 'input'
            : !sameData(expected.simulation, current.simulation) ||
                !sameData(expected.scenes, current.scenes)
              ? 'state'
              : sample.emitted !== profile.outputs
                ? 'output'
                : undefined
      if (reason) difference ??= { step: current.clock.steps, reason }
    })
    const trace = last ? isolated.trace(last) : []
    if (firstChange !== undefined && (!difference || difference.step >= firstChange))
      difference = { step: firstChange, reason: 'input' }
    const mismatch = Math.min(requests.length, result.requests.length)
    const n = requests.findIndex((request, i) => !sameData(request, result.requests[i]))
    if (n !== -1 || requests.length !== result.requests.length) {
      const sample = samples.find((s) => s.emitted > (n < 0 ? mismatch : n))
      const at = sample?.snapshot.clock.steps ?? result.snapshot.clock.steps
      if (!difference || difference.step > at) difference = { step: at, reason: 'output' }
    }
    return freeze({
      grade: changes.length ? ('conditional' as const) : ('exact' as const),
      result,
      trace,
      replacements,
      difference,
      matched: !difference,
    })
  } catch (error) {
    return review(asIssue(error).code)
  } finally {
    isolated.close()
  }
}

const observation = z.strictObject({
  id: z.string().min(1),
  run: z.string().min(1),
  step: z.int().nonnegative(),
  order: z.int().nonnegative(),
  parent: z.string().min(1).optional(),
  submission: z.int().positive().optional(),
  kind: z.enum(['event', 'submission', 'sample']),
})
export type AuthoringObservation = z.infer<typeof observation>

/** Classify each proposed link using recorded provenance. A submission ID cannot establish GPU duration. */
export function traceAuthoringCause(records: readonly AuthoringObservation[], path: readonly string[]) {
  const table = new Map<string, AuthoringObservation>()
  for (const item of z.array(observation).parse(records)) {
    ensure(!table.has(item.id), 'duplicateEvidence')
    table.set(item.id, item)
  }
  return path.slice(1).map((to, i) => {
    const from = path[i],
      a = table.get(from),
      b = table.get(to)
    const paired = a && b && a.run === b.run && a.order < b.order && a.step <= b.step
    const complete = (n: AuthoringObservation) => n.kind !== 'submission' || n.submission !== undefined
    const relation =
      paired && b.parent === a.id && complete(a) && complete(b)
        ? 'recorded'
        : paired && a.step === b.step
          ? 'adjacent'
          : 'unknown'
    return { from, to, relation }
  })
}
