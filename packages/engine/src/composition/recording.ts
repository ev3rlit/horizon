import * as z from 'zod'
import { freeze, walkData } from '../declarations.js'
import { attempt, EngineFault, issue, type EngineIssue, type Result } from '../result.js'
import type {
  Simulation,
  Output,
  Trace,
  Decision,
  EffectChange,
  Observers,
  SimulationFactory,
} from './simulation.js'
import { ticks } from './plan.js'
import {
  frequencySchema,
  replaySchema,
  type FrequencyTrigger,
  type GameInput,
  type Ref,
} from './schema.js'
import { advanceFrequency, frequencyOf, type Frequency } from './frequency.js'
import { checkInputs } from './input.js'
import type { EventRoutes } from './fields.js'

export type PlaybackInputs = { inputs?: readonly GameInput[]; seed?: number }
export type Sampling = { through: number; step?: number | FrequencyTrigger; samples?: readonly number[] }
export type Recording = PlaybackInputs & Sampling
const commands = z.strictObject({
  seed: z.uint32().default(0),
  inputs: replaySchema.default([]),
})
const timing = z.strictObject({
  through: z.number().min(0).max(86400),
  step: z.union([z.number().min(0.000001).max(86400), frequencySchema]).optional(),
  samples: z.array(z.number().min(0).max(86400)).max(4096).default([]),
})
export const recordingSchema = commands.extend(timing.shape)

function observations() {
  return {
    changes: [] as Trace[],
    decisions: [] as Decision[],
    outputs: [] as Output[],
    effects: [] as EffectChange[],
    diagnostics: [] as EngineIssue[],
  }
}
export type ReplayFrame = ReturnType<typeof observations> & {
  tick: number
  state: ReturnType<Simulation['inspect']>
  error?: EngineIssue
}

type Validated = z.infer<typeof recordingSchema>
type Commands = Readonly<{ seed: number; inputs: readonly Readonly<GameInput>[] }>
export interface InputPlan extends SimulationFactory<Observers> {
  readonly ir: Commands
  replay(timing: Sampling): Result<ReplayPlan>
}
export interface ReplayPlan extends SimulationFactory<Observers>, Iterable<ReplayFrame> {
  readonly ir: Commands &
    Readonly<{ through: number; step?: number | Readonly<FrequencyTrigger>; samples: readonly number[] }>
  readonly schedule: Readonly<{
    endTick: number
    stepTicks: number | null
    frequency?: Readonly<Frequency>
    sampleTicks: readonly number[]
  }>
  frames(): Generator<ReplayFrame>
}

// Recording is also a TypeScript options object. Dropping a top-level
// optional property whose value is undefined preserves the default, but
// nested data must still be complete JSON. Copy descriptors, never values.
function options(source: unknown) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return source
  const fields = Object.getOwnPropertyDescriptors(source)
  for (const name of ['step', 'samples', 'inputs', 'seed']) {
    const own = fields[name]
    if (own?.enumerable && 'value' in own && own.value === undefined)
      Reflect.deleteProperty(fields, name)
  }
  return Object.create(Object.getPrototypeOf(source), fields) as unknown
}

function read<S extends z.ZodType>(schema: S, source: unknown): z.output<S> {
  const data = options(source)
  walkData(data, { numbers: 'schema' })
  return freeze(schema.parse(data))
}

/** Bind commands and sample times together or in two independent steps.
 * Every iterator and prepared run gets its own live state. */
export function recordings(
  routes: EventRoutes,
  checkDuration: (seconds: number) => void,
  setup: (seed: number, inputs: GameInput[]) => SimulationFactory<Observers>,
) {
  function attach(ir: z.infer<typeof commands>) {
    checkInputs(ir.inputs, routes)
    return setup(ir.seed, ir.inputs)
  }
  function sample(ir: Validated, factory: SimulationFactory<Observers>): ReplayPlan {
    checkDuration(ir.through)
    const schedule = freeze({
      endTick: ticks(ir.through),
      stepTicks: typeof ir.step === 'number' ? ticks(ir.step) : null,
      ...(typeof ir.step === 'object' && { frequency: frequencyOf(ir.step, ['step']) }),
      sampleTicks: [...new Set(ir.samples.map(ticks))].sort((a, b) => a - b),
    })
    const frames = () => play(factory.prepare, schedule)
    return Object.freeze({ ir, schedule, ...factory, frames, [Symbol.iterator]: frames })
  }
  function withInputs(source: PlaybackInputs = {}): Result<InputPlan> {
    return attempt(
      () => {
        const ir = read(commands, source)
        const factory = attach(ir)
        return Object.freeze({
          ir,
          ...factory,
          replay(spec: Sampling) {
            return attempt(
              () => sample(Object.freeze({ ...ir, ...read(timing, spec) }), factory),
              'validation',
              'replay.invalid',
            )
          },
        })
      },
      'validation',
      'input.invalid',
    )
  }
  function replay(source: unknown): Result<ReplayPlan> {
    return attempt(
      () => {
        const ir = read(recordingSchema, source)
        return sample(ir, attach(ir))
      },
      'validation',
      'replay.invalid',
    )
  }
  return { withInputs, replay }
}

/** A private cursor per traversal. Emit zero, regular samples and requested
 * instants in order, merging ties. The verifier uses the same obligations
 * as playback without running the game or preallocating a frame list. */
export function samplingCursor({ stepTicks, frequency, sampleTicks }: ReplayPlan['schedule']) {
  const grid = { due: 0, phase: frequency?.bias ?? 0 }
  let index = 0
  return () => {
    const due = Math.min(grid.due, sampleTicks[index] ?? Infinity)
    if (due === grid.due) {
      if (frequency) advanceFrequency(grid, frequency)
      else grid.due += stepTicks ?? Infinity
    }
    if (due === sampleTicks[index]) index++
    return due
  }
}

/** Yield the original clock boundaries plus the optional regular grid.
 * Interrupted inputs at the same tick remain distinct frames. */
export function* advanceReplay(
  sim: Simulation,
  schedule: ReplayPlan['schedule'],
  fields?: readonly Ref[],
) {
  const end = schedule.endTick
  const sampleInputs = fields && sim.inputSampler(fields)
  const nextSample = samplingCursor(schedule)
  let sample = nextSample()
  for (let n = 0; n < 200000; n++) {
    const target = Math.min(sample, end, sim.nextTick ?? Infinity)
    const capture = sampleInputs?.(target)
    const result = capture?.result ?? sim.tryAdvanceToTick(target)
    if (target === sample) sample = nextSample()
    const tick = sim.tick
    yield {
      tick,
      ...(!result.ok && { error: result.error }),
      ...(capture && { inputs: capture.samples }),
    }
    // A failed clock sample rolls back time. With no new input a retry
    // would hit the same expiry forever, so return after reporting it.
    if (!result.ok && (result.error.kind === 'invariant' || tick < target)) return
    if (tick === end && (sim.nextTick ?? Infinity) > end) return
  }
  throw new EngineFault(issue('replay.limit', { context: { frames: 200000 } }))
}

function* play(
  start: (observers: Observers) => Simulation,
  schedule: ReplayPlan['schedule'],
): Generator<ReplayFrame> {
  let events = observations()
  const sim = start({
    onEmit: (o) => events.outputs.push(o),
    onDecision: (d) => events.decisions.push(d),
    onChange: (e) => events.changes.push(e),
    onEffect: (e) => events.effects.push(e),
    onError: (e) => events.diagnostics.push(e),
  })
  try {
    for (const { tick, error } of advanceReplay(sim, schedule)) {
      yield freeze({ tick, state: sim.inspect(), ...events, ...(error && { error }) })
      events = observations()
    }
  } finally {
    sim.dispose()
  }
}
