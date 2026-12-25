import { exactTicks, isDuration } from '../chrono/ticks.js'
import type { Seconds } from '../composition/schema.js'
import { err, issue, ok, type Result } from '../result.js'
import { device, type AudioPort } from './device.js'
import type { AudioGraphPlan } from './graph.js'

export type { AudioPort } from './device.js'
export type PlaybackState = 'ready' | 'playing' | 'fading' | 'closed'
type Levels = Readonly<Record<string, number>>
export type AudioPlayback = Readonly<{
  state: PlaybackState
  start(levels: Levels, at?: number): Result<void>
  update(levels: Levels, at?: number, immediate?: boolean): Result<void>
  fade(at?: number, duration?: Seconds): Result<void>
  close(): Result<void>
}>

/** Bind a validated, portable plan to a Web Audio context or a compatible
 * host. Absolute times run on that host's clock, in seconds. Rejections
 * are retryable. An effect failure permanently closes this connection. */
export function connectAudio<Clip extends object>(
  plan: AudioGraphPlan,
  port: AudioPort<Clip>,
  recordings: Readonly<Record<string, NoInfer<Clip>>>,
): Result<AudioPlayback> {
  const graph = device(port)
  let state: PlaybackState = 'ready'
  let began = 0,
    latest = 0
  function fail(operation: string, error: unknown) {
    state = 'closed'
    return graph.dispose(operation, { error })
  }
  try {
    const attached = graph.attach(plan, recordings)
    if (!attached.ok) return attached
    const master = attached.value
    const { attack, gain, release } = plan.output
    function schedule(
      operation: 'start' | 'update' | 'fade',
      time: number | undefined,
      perform: (at: number) => Result<void>,
    ) {
      const reject = (code: string, path: string[] = []) =>
        err(
          issue(code, {
            phase: 'effect',
            kind: 'rejection',
            path,
            context: { operation, state },
          }),
        )
      if (state !== (operation === 'start' ? 'ready' : 'playing')) return reject('audio.state')
      try {
        const at = time === undefined ? port.currentTime : time
        if (!Number.isFinite(at) || at < 0) return reject('audio.time', ['at'])
        // Fade controls a separate lane. Allow cutting a pre-scheduled
        // offline performance short, but never before its first sample.
        if (at < (operation === 'fade' ? began : latest)) return reject('audio.order', ['at'])
        return perform(at)
      } catch (error) {
        return fail(operation, error)
      }
    }
    const play: AudioPlayback = {
      get state() {
        return state
      },
      start: (levels, time) =>
        schedule('start', time, (at) => {
          const values = plan.sample(levels)
          if (!values.ok) return values
          graph.apply(values.value, at, true)
          if (attack) {
            master.setValueAtTime(0, at)
            master.linearRampToValueAtTime(gain, at + attack)
          } else master.setValueAtTime(gain, at)
          graph.start(at)
          began = latest = at
          state = 'playing'
          return ok(undefined)
        }),
      update: (levels, time, immediate = false) =>
        schedule('update', time, (at) => {
          if (typeof immediate !== 'boolean')
            return err(
              issue('audio.immediate', { phase: 'effect', kind: 'rejection', path: ['immediate'] }),
            )
          const values = plan.sample(levels)
          if (!values.ok) return values
          graph.apply(values.value, at, immediate)
          latest = at
          return ok(undefined)
        }),
      fade: (time, duration = release) =>
        schedule('fade', time, (at) => {
          if (
            typeof duration !== 'number' ||
            !isDuration(duration) ||
            exactTicks(duration) === undefined
          )
            return err(
              issue('audio.duration', { phase: 'effect', kind: 'rejection', path: ['duration'] }),
            )
          const end = at + duration
          master.cancelAndHoldAtTime(at)
          if (duration) master.linearRampToValueAtTime(0, end)
          else master.setValueAtTime(0, end)
          graph.stop(end)
          state = 'fading'
          return ok(undefined)
        }),
      close() {
        if (state === 'closed') return ok(undefined)
        state = 'closed'
        return graph.dispose('close')
      },
    }
    return ok(Object.freeze(play))
  } catch (error) {
    return fail('connect', error)
  }
}
