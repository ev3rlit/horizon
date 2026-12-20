import { exactTicks, maxDurationSeconds, ticks, through } from '../chrono/ticks.js'
import { withParts, type ResultPart } from '../composition/parts.js'
import type { Output } from '../composition/events.js'
import { checkTree, freeze, walkData } from '../declarations.js'
import { EngineFault, attempt, issue, schemaIssue, type Result } from '../result.js'
import { soundtrackSchema, soundtrack, type Soundtrack, maxOutputs } from './schema.js'
import { compileMusicResult, type MusicPlan, type Routing } from './music.js'
import { mixer, type MixInto } from './pcm.js'
import { gainsAt, angleTo, type Transition } from './envelope.js'

export type MusicFrame = Readonly<{
  time: number
  output?: number
  target: string
  progress: number
  gains: readonly number[]
}>
export type SoundtrackPlan = Readonly<{
  ir: Soundtrack
  music: MusicPlan
  transitions: readonly Transition[]
  duration: number
  mixInto: MixInto
  read(time: number): Result<MusicFrame>
  branch(time: number, ...parts: ResultPart<Output>[]): Result<SoundtrackPlan>
}>

function clock(time: number, editing = false) {
  const tick = typeof time === 'number' ? ticks(time) : NaN
  if (!Number.isSafeInteger(tick) || (editing && (time < 0 || time > maxDurationSeconds)))
    throw new EngineFault(issue('music.time', { kind: 'rejection', path: ['time'] }))
  return tick
}
type History = {
  times: Float64Array
  remaining: Int32Array
  starts: Float64Array
  transitions: readonly Transition[]
}
type Cut = History & { tick: number; count: number }

function schedule(
  music: MusicPlan,
  routes: ReadonlyMap<string, Routing>,
  outputs: readonly Output[],
  cut?: Cut,
): SoundtrackPlan {
  const offset = cut?.count ?? 0
  const times = new Float64Array(outputs.length)
  const remaining = new Int32Array(outputs.length + 1)
  const transitions: Transition[] = []
  if (cut) {
    times.set(cut.times.subarray(0, offset))
    remaining.set(cut.remaining.subarray(0, offset + 1))
    transitions.push(...cut.transitions.slice(0, through(cut.starts, cut.tick)))
  } else remaining[0] = walkData(soundtrack(music.ir))
  const gains = new Float64Array(music.stems.length)
  for (let i = offset; i < outputs.length; i++) {
    const output = outputs[i]
    const path = ['outputs', i, 'time']
    const tick = exactTicks(output.time)
    if (tick === undefined) throw new EngineFault(issue('music.precision', { phase: 'compile', path }))
    if (cut && tick < cut.tick)
      throw new EngineFault(issue('music.past', { phase: 'compile', path, context: { tick: cut.tick } }))
    if (i && tick < times[i - 1]) throw new EngineFault(issue('music.order', { phase: 'compile', path }))
    times[i] = tick
    remaining[i + 1] = walkData(output, { nodes: remaining[i], prefix: ['outputs', i] })
    freeze(output)
    const route = routes.get(output.name)
    if (!route || (route.entity && route.entity !== output.entity)) continue
    const previous = transitions.at(-1)
    // Repeated reports must not stretch a fade indefinitely. A different
    // route may still ask for a cut to the same target before it settles.
    if (previous?.route === route.id) continue
    gainsAt(previous, tick, gains)
    const from = Array.from(gains)
    const angle = angleTo(from, route.target)
    if (!angle && (!previous || previous.target === route.target)) continue
    transitions.push(
      freeze({
        output: i,
        route: route.id,
        tick,
        length: angle ? ticks(route.duration) : 0,
        target: route.target,
        from,
        angle,
      }),
    )
  }
  const starts = Float64Array.from(transitions, (t) => t.tick)
  const last = transitions.at(-1)
  const duration = last ? (last.tick + last.length) / 1e6 : 0
  const ir: Soundtrack = Object.freeze({
    kind: 'soundtrack',
    version: 1,
    music: music.ir,
    outputs: Object.freeze(outputs),
  })
  function read(time: number) {
    return attempt(
      () => {
        const tick = clock(time)
        const active = transitions[through(starts, tick) - 1]
        const progress = gainsAt(active, tick, gains)
        return freeze({
          time: tick / 1e6,
          ...(active ? { output: active.output } : {}),
          target: music.stems[active?.target ?? 0].id,
          progress,
          gains: Array.from(gains),
        })
      },
      'runtime',
      'music.frame',
    )
  }
  function branch(time: number, ...parts: ResultPart<Output>[]) {
    return withParts<Output, SoundtrackPlan>(parts, (items) => {
      const tick = clock(time, true)
      const count = through(times, tick)
      if (count === outputs.length && !items.length) return plan
      const next = outputs.slice(0, count)
      const list = soundtrackSchema.shape.outputs
      if (count + items.length > maxOutputs)
        throw new EngineFault(
          issue('music.capacity', {
            phase: 'validation',
            path: ['outputs'],
            context: { limit: maxOutputs },
          }),
        )
      for (const item of items) {
        const parsed = list.element.safeParse(item)
        if (!parsed.success) throw new EngineFault(schemaIssue(parsed.error, ['outputs', next.length]))
        next.push(parsed.data)
      }
      return schedule(music, routes, next, { times, remaining, starts, transitions, tick, count })
    })
  }
  const plan: SoundtrackPlan = Object.freeze({
    ir,
    music,
    transitions: Object.freeze(transitions),
    mixInto: mixer(music.stems, transitions),
    duration,
    read,
    branch,
  })
  return plan
}

export function compileSoundtrack(source: unknown) {
  checkTree(source)
  const { music, outputs } = soundtrackSchema.parse(source)
  const compiled = compileMusicResult(music)
  if (!compiled.ok) throw new EngineFault({ ...compiled.error, path: ['music', ...compiled.error.path] })
  const routes = new Map(compiled.value.routes.map((r) => [r.id, r]))
  return schedule(compiled.value, routes, outputs)
}
export const compileSoundtrackResult = (source: unknown): Result<SoundtrackPlan> =>
  attempt(() => compileSoundtrack(source), 'compile', 'music.invalid')
export const inspectSoundtrack = ({ ir, duration, transitions }: SoundtrackPlan) =>
  Object.freeze({ music: ir.music.id, outputs: ir.outputs.length, duration, transitions })
