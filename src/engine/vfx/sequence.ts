import { z } from 'zod'
import { animationTick } from '../animation/track.js'
import { exactTicks, maxDurationSeconds, ticks } from '../chrono/ticks.js'
import { withParts, type ResultPart } from '../composition/parts.js'
import { timeUnit, type Seconds } from '../composition/schema.js'
import type { Part } from '../composition/dsl.js'
import { checkTree, freeze, walkData } from '../declarations.js'
import { normalized3 } from '../direction.js'
import { attempt, EngineFault, issue, schemaIssue, type Result } from '../result.js'
import { compileVfxResult, type VfxPlan } from './compile.js'
import type { VfxFrame, VfxInstance } from './frame.js'
import { emissionSchema, maxParticles, vfxSchema, type Emission, type Vfx } from './schema.js'

const burst = z.strictObject({ kind: z.literal('burst'), at: timeUnit, input: emissionSchema })
const maxBursts = 4096
const occurrences = z.array(burst).max(maxBursts)
export const vfxSequenceSchema = z.strictObject({
  kind: z.literal('vfxSequence'),
  version: z.literal(1),
  effect: vfxSchema,
  bursts: occurrences,
})
export type Burst = Readonly<{ kind: 'burst'; at: Seconds; input: Emission }>
export type VfxSequence = Readonly<{
  kind: 'vfxSequence'
  version: 1
  effect: Vfx
  bursts: readonly Burst[]
}>
export type BurstFrame = Readonly<{ index: number; at: Seconds; frame: VfxFrame }>
export type VfxSequencePlan = Readonly<{
  ir: VfxSequence
  effect: VfxPlan
  peak: number
  duration: number
  read(time: number): Result<readonly BurstFrame[]>
  branch(time: number, ...bursts: ResultPart<Burst>[]): Result<VfxSequencePlan>
}>
export const burstAt = (at: Seconds, input: Emission): Burst => ({ kind: 'burst', at, input })
export function vfxSequence(base: Vfx | VfxSequence, ...parts: Part<Burst>[]): VfxSequence {
  return base.kind === 'vfxSequence'
    ? { ...base, bursts: [...base.bursts, ...parts.flat()] }
    : { kind: 'vfxSequence', version: 1, effect: base, bursts: parts.flat() }
}
export const vfxSequenceResult = (base: Vfx | VfxSequence, ...parts: ResultPart<Burst>[]) =>
  withParts<Burst, VfxSequence>(parts, (items) => {
    checkTree(base)
    const doc = vfxSequence(base, items)
    checkTree(doc)
    return vfxSequenceSchema.parse(doc) as VfxSequence
  })

function clock(time: number, editing = false) {
  const tick = animationTick(time)
  if (tick === undefined || (editing && (time < 0 || time > maxDurationSeconds)))
    throw new EngineFault(issue('vfx.time', { kind: 'rejection', path: ['time'] }))
  return tick
}
// Index immediately after the last event at a tick. At the beginning of
// an effect's lifetime its slot already belongs to it, at the end it is free.
function through(starts: Float64Array, tick: number, hi = starts.length) {
  let lo = 0
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (starts[mid] <= tick) lo = mid + 1
    else hi = mid
  }
  return lo
}
type WindowIndex = { starts: Float64Array; peaks: Uint16Array; room: Int32Array }
type Cut = WindowIndex & { from: number; tick: number }

// Save inclusive prefix maxima and remaining declaration budgets alongside
// the clock. Discarding the future must release its peak and its node budget.
function schedule(effect: VfxPlan, bursts: readonly Burst[], cut?: Cut): VfxSequencePlan {
  const count = bursts.length,
    from = cut?.from ?? 0
  const starts = new Float64Array(count)
  const peaks = new Uint16Array(count + 1)
  const room = new Int32Array(count + 1)
  const span = ticks(effect.duration)
  if (cut) {
    starts.set(cut.starts.subarray(0, from))
    peaks.set(cut.peaks.subarray(0, from + 1))
    room.set(cut.room.subarray(0, from + 1))
  } else room[0] = walkData(vfxSequence(effect.ir))
  let first = from < count ? through(starts, ticks(bursts[from].at) - span, from) : 0
  for (let i = from; i < count; i++) {
    const item = bursts[i]
    const path = ['bursts', i, 'at']
    const start = exactTicks(item.at)
    if (start === undefined) throw new EngineFault(issue('vfx.precision', { phase: 'compile', path }))
    if (cut && start < cut.tick)
      throw new EngineFault(issue('vfx.past', { phase: 'compile', path, context: { tick: cut.tick } }))
    if (i && start < starts[i - 1]) throw new EngineFault(issue('vfx.order', { phase: 'compile', path }))
    if (!normalized3(item.input.normal))
      throw new EngineFault(
        issue('vfx.normal', { phase: 'compile', path: ['bursts', i, 'input', 'normal'] }),
      )
    room[i + 1] = walkData(item, { nodes: room[i], prefix: ['bursts', i] })
    freeze(item)
    starts[i] = start
    while (first <= i && starts[first] + span <= start) first++
    const peak = Math.max(peaks[i], (i + 1 - first) * effect.capacity)
    if (peak > maxParticles)
      throw new EngineFault(
        issue('vfx.overlap', { phase: 'compile', path, context: { limit: maxParticles, peak } }),
      )
    peaks[i + 1] = peak
  }
  return replay(effect, Object.freeze(bursts), { starts, peaks, room })
}

function replay(effect: VfxPlan, bursts: readonly Burst[], index: WindowIndex): VfxSequencePlan {
  const ir: VfxSequence = Object.freeze({ kind: 'vfxSequence', version: 1, effect: effect.ir, bursts })
  const { starts, peaks } = index,
    span = ticks(effect.duration)
  const peak = peaks[bursts.length]
  const duration = starts.length && span ? (starts[starts.length - 1] + span) / 1e6 : 0
  // Only the previous window can retain velocity columns. Seeking to a
  // distant event never allocates data for skipped or already expired bursts.
  let cache = new Map<number, VfxInstance>()
  function read(time: number) {
    return attempt(
      () => {
        const tick = clock(time)
        const next = new Map<number, VfxInstance>()
        const frames: BurstFrame[] = []
        const end = through(starts, tick)
        for (let i = through(starts, tick - span); i < end; i++) {
          const entry = bursts[i]
          let instance = cache.get(i)
          if (!instance) {
            const start = effect.spawn(entry.input)
            if (!start.ok)
              throw new EngineFault({
                ...start.error,
                path: ['bursts', i, 'input', ...start.error.path],
              })
            instance = start.value
          }
          const frame = instance.read((tick - starts[i]) / 1e6)
          if (!frame.ok)
            throw new EngineFault({
              ...frame.error,
              path: ['effect', ...frame.error.path],
              context: { ...frame.error.context, burst: i },
            })
          next.set(i, instance)
          if (frame.value.layers.length) frames.push({ index: i, at: entry.at, frame: frame.value })
        }
        cache = next
        return freeze(frames)
      },
      'runtime',
      'vfx.frame',
    )
  }
  function branch(time: number, ...parts: ResultPart<Burst>[]) {
    return withParts<Burst, VfxSequencePlan>(parts, (items) => {
      const tick = clock(time, true)
      const from = through(starts, tick)
      if (from === bursts.length && items.length === 0) return plan
      const selected = bursts.slice(0, from)
      if (from + items.length > maxBursts) {
        const result = z.array(z.unknown()).max(maxBursts).safeParse(selected.concat(items))
        if (!result.success) throw new EngineFault(schemaIssue(result.error, ['bursts']))
      }
      for (const item of items) {
        const parsed = burst.safeParse(item)
        if (!parsed.success)
          throw new EngineFault(schemaIssue(parsed.error, ['bursts', selected.length]))
        selected.push(parsed.data)
      }
      return schedule(effect, selected, { ...index, tick, from })
    })
  }
  const plan: VfxSequencePlan = Object.freeze({ ir, effect, peak, duration, read, branch })
  return plan
}

export function compileVfxSequence(source: unknown): VfxSequencePlan {
  checkTree(source)
  const { effect, bursts } = vfxSequenceSchema.parse(source)
  const plan = compileVfxResult(effect)
  if (!plan.ok) throw new EngineFault({ ...plan.error, path: ['effect', ...plan.error.path] })
  return schedule(plan.value, bursts)
}
export const compileVfxSequenceResult = (source: unknown): Result<VfxSequencePlan> =>
  attempt(() => compileVfxSequence(source), 'compile', 'vfx.invalid')
export const inspectVfxSequence = ({ ir, effect, duration, peak }: VfxSequencePlan) =>
  Object.freeze({ effect: effect.ir.id, bursts: ir.bursts.length, duration, peak })
