import { z } from 'zod'
import { freeze } from '../declarations.js'
import { attempt, EngineFault, issue, type EngineIssue, type SourcePath } from '../result.js'
import {
  compileGame,
  type Simulation,
  type Output,
  type Trace,
  type Decision,
  type EffectChange,
} from './simulation.js'
import { ticks } from './plan.js'
import { replaySchema, type GameInput } from './schema.js'
import type { CompileOptions } from './algebra.js'

export type Recording = {
  inputs?: readonly GameInput[]
  seed?: number
  through: number
  step?: number
  samples?: readonly number[]
}
const recording = z.strictObject({
  seed: z.uint32().default(0),
  inputs: replaySchema.default([]),
  through: z.number().min(0).max(86400),
  step: z.number().min(0.000001).max(86400).optional(),
  samples: z.array(z.number().min(0).max(86400)).max(4096).default([]),
})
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

/** Yield the original clock boundaries, plus optional regular samples.
 * Interrupted inputs at the same tick remain distinct frames. */
export function* replayFrames(
  source: unknown,
  spec: Recording,
  options: CompileOptions = {},
): Generator<ReplayFrame> {
  const { seed, inputs, through, step, samples } = recording.parse(spec)
  const instants = [...new Set(samples.map(ticks))].sort((a, b) => a - b)
  const end = ticks(through),
    interval = step === undefined ? Infinity : ticks(step)
  const plan = compileGame(source, options)
  plan.checkDuration(through)
  let events = observations()
  const sim = plan.prepare({
    seed,
    inputs,
    onEmit: (o) => events.outputs.push(o),
    onDecision: (d) => events.decisions.push(d),
    onChange: (e) => events.changes.push(e),
    onEffect: (e) => events.effects.push(e),
    onError: (e) => events.diagnostics.push(e),
  })
  try {
    let grid = 0,
      point = 0
    for (let n = 0; n < 200000; n++) {
      const target = Math.min(grid, end, sim.nextTick ?? Infinity, instants[point] ?? Infinity)
      const result = sim.tryAdvanceTo(target / 1e6)
      if (target === grid) grid += interval
      if (target === instants[point]) point++
      const tick = ticks(sim.time)
      yield freeze({ tick, state: sim.inspect(), ...events, ...(!result.ok && { error: result.error }) })
      events = observations()
      // A failed clock sample rolls back time. With no new input a retry
      // would hit the same expiry forever, so return after reporting it.
      if (!result.ok && (result.error.kind === 'invariant' || tick < target)) return
      if (tick === end && (sim.nextTick ?? Infinity) > end) return
    }
    throw new EngineFault(issue('replay.limit', { context: { frames: 200000 } }))
  } finally {
    sim.dispose()
  }
}

function describe(value: unknown) {
  if (value === undefined) return '<missing>'
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value
  if (typeof value === 'string') return value.slice(0, 512)
  return Array.isArray(value) ? 'array' : 'object'
}
function difference(left: unknown, right: unknown, path: SourcePath, tick: number) {
  if (left === right) return
  if (
    left &&
    right &&
    typeof left === 'object' &&
    typeof right === 'object' &&
    Array.isArray(left) === Array.isArray(right)
  ) {
    const array = Array.isArray(left)
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      path.push(array ? Number(key) : key)
      difference(
        Object.hasOwn(left, key) ? Reflect.get(left, key) : undefined,
        Object.hasOwn(right, key) ? Reflect.get(right, key) : undefined,
        path,
        tick,
      )
      path.pop()
    }
    return
  }
  throw new EngineFault(
    issue('replay.diverged', {
      path,
      context: { tick, expected: describe(left), actual: describe(right) },
    }),
  )
}
export function compareReplays(left: Iterable<ReplayFrame>, right: Iterable<ReplayFrame>) {
  return attempt(
    () => {
      const a = left[Symbol.iterator](),
        b = right[Symbol.iterator]()
      let frames = 0,
        outputs = 0,
        errors = 0,
        interruptions = 0,
        decisions = 0
      try {
        for (;;) {
          const x = a.next(),
            y = b.next()
          if (x.done && y.done) return { frames, outputs, errors, interruptions, decisions }
          const one = x.done ? undefined : x.value,
            two = y.done ? undefined : y.value
          difference(one, two, ['frames', frames], one?.tick ?? two!.tick)
          frames++
          outputs += one!.outputs.length
          errors += one!.diagnostics.length
          if (one!.error) interruptions++
          decisions += one!.decisions.length
        }
      } finally {
        a.return?.()
        b.return?.()
      }
    },
    'runtime',
    'replay.invalid',
  )
}
export const verifyReplay = (source: unknown, recording: Recording, options?: CompileOptions) =>
  compareReplays(replayFrames(source, recording, options), replayFrames(source, recording, options))
