import { z } from 'zod'
import { limits } from '../limits.js'
import { captureValue, invalidValue, missingTarget } from './fields.js'
import type { World } from '../world.js'
import { attempt, EngineFault, issue, type EngineIssue } from '../result.js'
import { receivers } from '../subscription.js'
import { advancePlayback, advancePlaybackToTick, playbackHistory } from './playback.js'
import { checkedTick, requestedTick } from './input.js'
import {
  gameSchema,
  referenceSchema,
  inputSchema,
  replaySchema,
  type GameInput,
  type EventValue,
  type Ref,
} from './schema.js'
import { CompositionError, keyOf, ticks } from './plan.js'
import type { TelemetryOptions } from './telemetry.js'
import { compileGame, type ErrorHandling, type GamePlan, type Output } from './game-compiler.js'

// Only draw-time uniforms are writable here. Bindings are offsets to the
// artist's current base, so Studio sliders and a score can coexist.
type Settings = {
  environment: Record<'haze' | 'clouds' | 'azimuth' | 'elevation', number>
  render: Record<'bloom' | 'exposure', number>
}
function setting<T extends 'environment' | 'render', K extends keyof Settings[T] & keyof typeof limits>(
  group: T,
  key: K,
  enabled: (base: number) => boolean = () => true,
) {
  const { min, max } = limits[key]
  return {
    read: (frame: Settings) => Number(frame[group][key]),
    apply(frame: Settings, amount: number) {
      const base = this.read(frame)
      if (!enabled(base)) return
      const value = Math.min(max, Math.max(min, base + amount))
      frame[group][key] = value as Settings[T][K]
    },
  }
}
const channels = {
  'environment.haze': setting('environment', 'haze'),
  'environment.clouds': setting('environment', 'clouds'),
  'environment.azimuth': setting('environment', 'azimuth'),
  'environment.elevation': setting('environment', 'elevation'),
  // Zero is the renderer's explicit opt-out, including the draft quality preset.
  'render.bloom': setting('render', 'bloom', (base) => base > 0),
  'render.exposure': setting('render', 'exposure'),
}
export type Channel = keyof typeof channels
export const channel = z.enum(Object.keys(channels) as Channel[])
/** Read one bindable setting of a rendered frame. */
export function channelValue(frame: Settings, key: Channel) {
  return channels[key].read(frame)
}
export const bindingSchema = z.strictObject({
  kind: z.literal('bind'),
  channel,
  source: referenceSchema,
})
export type Binding = z.infer<typeof bindingSchema>
/** Drive a rendering setting of a world, such as clouds or exposure, from a component. */
export const bind = (channel: Channel, source: Ref): Binding => ({ kind: 'bind', channel, source })
const score = z.strictObject({
  enabled: z.boolean().optional(),
  intensity: z.number().min(0).max(2).optional(),
  game: gameSchema,
  bindings: z.array(bindingSchema).max(channel.options.length),
  inputs: replaySchema.optional(),
})
export type Score = z.infer<typeof score>
const compiled = new WeakMap<Score, GamePlan>()

export const simulationSchema = score.superRefine((data, ctx) => {
  let plan: GamePlan
  try {
    plan = compileGame(data.game)
  } catch (error) {
    ctx.addIssue({
      code: 'custom',
      path: ['game', ...(error instanceof CompositionError ? error.path : [])],
      message: (error as Error).message,
    })
    return
  }
  const seen = new Set<Channel>()
  for (const [i, { event, entity, value }] of (data.inputs ?? []).entries()) {
    if (!plan.accepts(event, entity)) {
      const error = missingTarget(plan, event, entity, ['inputs', i])
      ctx.addIssue({
        code: 'custom',
        path: error ? [...error.path] : ['inputs', i],
        message: error?.message ?? '연결되지 않은 입력 이벤트 ' + event,
      })
    } else {
      const bad = invalidValue(plan.fieldsFor(event), value)
      if (bad !== undefined)
        ctx.addIssue({
          code: 'custom',
          path: ['inputs', i, 'value', ...bad],
          message: '입력 필드와 범위를 확인하세요. ' + event,
        })
    }
  }
  for (const [i, { channel, source }] of data.bindings.entries()) {
    if (!source.entity || !plan.has(source))
      ctx.addIssue({
        code: 'custom',
        path: ['bindings', i, 'source'],
        message: '알 수 없는 신호 ' + keyOf(source),
      })
    if (seen.has(channel))
      ctx.addIssue({ code: 'custom', path: ['bindings', i, 'channel'], message: '중복 채널 ' + channel })
    seen.add(channel)
  }
  // The game IR is immutable. A structured clone or edited document gets
  // its own validation/plan; never cache an invocation or shared clock.
  data.game = plan.ir
  compiled.set(data, plan)
})

function planFor(score: Score) {
  const cached = compiled.get(score)
  return cached?.ir === score.game ? cached : compileGame(score.game)
}

export function checkPlayback(score: Score, duration: number) {
  planFor(score).checkDuration(duration)
}

/** Create the playable game of a world, with seeking, inputs, outputs and errors. */
export function timeline(score: Score, seed: number, options: { telemetry?: TelemetryOptions } = {}) {
  const plan =
    options.telemetry === undefined
      ? planFor(score)
      : compileGame(score.game, { telemetry: options.telemetry })
  const bound = plan.withInputs({ seed, inputs: score.inputs })
  if (!bound.ok) throw new EngineFault(bound.error)
  const authored = bound.value
  const outputs = receivers<[output: Output]>()
  const errors = receivers<[error: EngineIssue, handling: ErrorHandling]>()
  let active = false
  function emit(output: Output) {
    if (active) outputs.deliver(output)
  }
  function deliver<T>(action: () => T) {
    active = true
    try {
      return action()
    } finally {
      active = false
    }
  }
  function start() {
    const history = playbackHistory()
    const run = authored.prepare({
      onEmit: emit,
      onError(error, handling) {
        history.record(run.tick, error, handling)
        if (active) errors.deliver(error, handling)
      },
    })
    try {
      advancePlayback(run, 0)
      const targets = score.bindings.map(({ channel, source }) => ({
        channel,
        source: keyOf(source),
        read: run.reader(source),
      }))
      return { run, targets, history }
    } catch (error) {
      run.dispose()
      throw error
    }
  }
  let state = start()
  let disposed = false
  const live: GameInput[] = []
  let cursor = 0
  let revision = 0
  function idle() {
    if (disposed) throw new EngineFault(issue('timeline.disposed'))
    if (active) throw new EngineFault(issue('timeline.reentrant', { kind: 'rejection' }))
  }
  function reset() {
    idle()
    const before = state
    state = start()
    cursor = 0
    before.run.dispose()
  }
  function seek(t: number, play = false, rawTick = false) {
    idle()
    const now = state.run.tick
    const target = rawTick ? checkedTick(t, now, true) : requestedTick(t, now, true)
    if (target < now) {
      reset()
      play = false
    }
    if (play) deliver(() => advance(target))
    else advance(target)
  }
  function advance(target: number) {
    while (cursor < live.length && ticks(live[cursor].at) <= target) {
      const input = live[cursor]
      advancePlayback(state.run, input.at)
      cursor++
      const replayed = state.run.trySend(input.event, input.value, input.entity)
      if (
        !replayed.ok &&
        (replayed.error.phase !== 'runtime' ||
          replayed.error.kind === 'invariant' ||
          replayed.error.kind === 'cancelled')
      )
        throw new EngineFault(replayed.error)
    }
    advancePlaybackToTick(state.run, target)
  }
  return {
    score,
    seed,
    // A host replacing several resources needs to check the timeline
    // before it commits a new stage or releases the currently visible one.
    assertIdle: idle,
    subscribeOutput(listener: (output: Output) => void) {
      if (disposed) throw new EngineFault(issue('timeline.disposed'))
      return outputs.subscribe(listener)
    },
    subscribeError(listener: (error: EngineIssue, handling: ErrorHandling) => void) {
      if (disposed) throw new EngineFault(issue('timeline.disposed'))
      return errors.subscribe(listener)
    },
    playTo(t: number) {
      seek(t, true)
    },
    tryPlayToTick(tick: number) {
      return attempt(() => {
        seek(tick, true, true)
        return state.run.tick
      })
    },
    tryPlayTo(t: number) {
      return attempt(() => {
        seek(t, true)
        return state.run.time
      })
    },
    dispose() {
      if (disposed) return
      idle()
      outputs.clear()
      errors.clear()
      disposed = true
      state.run.dispose()
      state.history.clear()
      live.length = 0
    },
    restart() {
      reset()
      live.length = 0
      revision++
    },
    get recordingRevision() {
      return revision
    },
    // Query the current execution without seeking, replaying or publishing.
    telemetry() {
      idle()
      return state.run.telemetry()
    },
    explainCause(target: Ref) {
      idle()
      return state.run.explainCause(target)
    },
    read(t: number, ref: Ref) {
      seek(t)
      return state.run.read(ref)
    },
    value(t: number, ref: Ref) {
      seek(t)
      return state.run.value(ref)
    },
    recording(): GameInput[] {
      // Authored cues precede live commands at the same microsecond.
      return [...authored.ir.inputs, ...live]
        .map((input) => ({
          ...input,
          at: ticks(input.at) / 1e6,
          ...(typeof input.value === 'object' && { value: { ...input.value } }),
        }))
        .sort((a, b) => a.at - b.at)
    },
    trySend(t: number, event: string, value: EventValue = 1, entity?: string) {
      return attempt(() => {
        idle()
        const targetError = missingTarget(plan, event, entity)
        if (targetError) throw new EngineFault(targetError)
        const input = inputSchema.parse({
          at: requestedTick(t, state.run.tick, true) / 1e6,
          event,
          value: captureValue(plan.fieldsFor(event), value, event, entity),
          ...(entity !== undefined && { entity }),
        })
        if (!plan.accepts(event, entity))
          throw new EngineFault(
            issue('input.unbound', { kind: 'rejection', path: ['event'], context: { event } }),
          )
        seek(t)
        if (cursor + authored.ir.inputs.length >= 4096)
          throw new EngineFault(issue('replay.limit', { kind: 'rejection', context: { inputs: 4096 } }))
        live.length = cursor
        live.push(input)
        cursor++
        // Delivery and game rules can fail after the input was recorded.
        // Publish the revision before observers see this command's outputs.
        revision++
        return deliver(() => state.run.send(event, input.value, entity))
      })
    },
    sample(world: World, t: number) {
      seek(t)
      const result = { environment: { ...world.environment }, render: { ...world.render } }
      for (const { channel, read } of state.targets)
        channels[channel].apply(result, read() * (score.intensity ?? 1))
      return result
    },
    inspect(t: number) {
      seek(t)
      return {
        graph: plan.graph,
        ...state.run.inspect(),
        diagnostics: state.history.inspect(),
        bindings: state.targets.map(({ channel, source, read }) => ({
          channel,
          source,
          offset: read() * (score.intensity ?? 1),
        })),
      }
    },
  }
}
export type Timeline = ReturnType<typeof timeline>
