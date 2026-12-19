import { z } from 'zod'
import { limits } from '../limits.js'
import type { World } from '../world.js'
import { gameSchema, referenceSchema, replaySchema, type Ref } from './schema.js'
import { CompositionError, keyOf, ticks } from './plan.js'
import { compileGame, type GamePlan } from './simulation.js'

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
const binding = z.strictObject({
  kind: z.literal('bind'),
  channel,
  source: referenceSchema,
})
export type Binding = z.infer<typeof binding>
export const bind = (channel: Channel, source: Ref): Binding => ({ kind: 'bind', channel, source })
const score = z.strictObject({
  enabled: z.boolean().optional(),
  intensity: z.number().min(0).max(2).optional(),
  game: gameSchema,
  bindings: z.array(binding).max(channel.options.length),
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
  for (const [i, { event, entity }] of (data.inputs ?? []).entries())
    if (!plan.accepts(event, entity))
      ctx.addIssue({
        code: 'custom',
        path: ['inputs', i],
        message: '연결되지 않은 입력 이벤트 ' + event,
      })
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
  function start() {
    const run = plan.create({ seed, inputs: score.inputs })
    const targets = score.bindings.map(({ channel, source }) => ({
      channel,
      source: keyOf(source),
      read: run.reader(source),
    }))
    return { run, targets }
  }
  let state = start()
  let disposed = false
  function seek(t: number) {
    if (disposed) throw Error('해제된 타임라인입니다.')
    if (ticks(t) < ticks(state.run.time)) {
      const previous = state
      state = start()
      previous.run.dispose()
    }
    state.run.advanceTo(t)
  }
  return {
    score,
    seed,
    dispose() {
      disposed = true
      state.run.dispose()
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
