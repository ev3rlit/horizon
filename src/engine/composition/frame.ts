import { z } from 'zod'
import { limits } from '../limits.js'
import { captureValue, invalidValue } from './fields.js'
import type { World } from '../world.js'
import { attempt, EngineFault, issue } from '../result.js'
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
import { compileGame, type GamePlan, type Output } from './simulation.js'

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
export function channelValue(frame: Settings, key: Channel) {
  return channels[key].read(frame)
}
export const bindingSchema = z.strictObject({
  kind: z.literal('bind'),
  channel,
  source: referenceSchema,
})
export type Binding = z.infer<typeof bindingSchema>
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
    if (!plan.accepts(event, entity))
      ctx.addIssue({
        code: 'custom',
        path: ['inputs', i],
        message: '연결되지 않은 입력 이벤트 ' + event,
      })
    else {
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

export function timeline(score: Score, seed: number) {
  const plan = planFor(score)
  const bound = plan.withInputs({ seed, inputs: score.inputs })
  if (!bound.ok) throw new EngineFault(bound.error)
  const authored = bound.value
  const listeners = new Set<(output: Output) => void>()
  let active = false
  function emit(output: Output) {
    if (!active || !listeners.size) return
    let failure: unknown[] | undefined
    for (const listener of [...listeners]) {
      if (!listeners.has(listener)) continue
      try {
        listener(output)
      } catch (error) {
        ;(failure ??= []).push(error)
      }
    }
    if (failure) throw failure[0]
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
    const run = authored.create({ onEmit: emit })
    const targets = score.bindings.map(({ channel, source }) => ({
      channel,
      source: keyOf(source),
      read: run.reader(source),
    }))
    return { run, targets }
  }
  let state = start()
  let disposed = false
  const live: GameInput[] = []
  let cursor = 0
  function reset() {
    if (disposed) throw new EngineFault(issue('timeline.disposed'))
    const before = state
    state = start()
    cursor = 0
    before.run.dispose()
  }
  function seek(t: number, play = false) {
    if (disposed) throw new EngineFault(issue('timeline.disposed'))
    if (ticks(t) < ticks(state.run.time)) {
      reset()
      play = false
    }
    while (cursor < live.length && ticks(live[cursor].at) <= ticks(t)) {
      const input = live[cursor]
      state.run.advanceTo(input.at)
      cursor++
      const replayed = state.run.trySend(input.event, input.value, input.entity)
      // Replaying a rejected input must not suspend the rest of the recording.
      if (!replayed.ok && replayed.error.kind === 'invariant') throw new EngineFault(replayed.error)
    }
    if (play) deliver(() => state.run.advanceTo(t))
    else state.run.advanceTo(t)
  }
  return {
    score,
    seed,
    subscribeOutput(listener: (output: Output) => void) {
      if (disposed) throw new EngineFault(issue('timeline.disposed'))
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    playTo(t: number) {
      if (listeners.size) seek(t, true)
    },
    dispose() {
      listeners.clear()
      disposed = true
      state.run.dispose()
      live.length = 0
    },
    restart() {
      reset()
      live.length = 0
    },
    read(t: number, ref: Ref) {
      seek(t)
      return state.run.read(ref)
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
        if (active) throw new EngineFault(issue('timeline.reentrant', { kind: 'rejection' }))
        const input = inputSchema.parse({
          at: ticks(t) / 1e6,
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
