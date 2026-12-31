/** Mix bounded, explicitly authorized device effects on a logical clock. @module */
import { catalog, type Catalog } from '../device/index.js'
import { err, issue, ok, type Result, type EngineIssue } from '../result.js'

export interface Effect {
  readonly id: string
  readonly sourceEpoch: number
  readonly startUs: number
  readonly durationUs: number
  readonly intensity: number
}
/** One connected actuator, including any asynchronous completion response. */
export interface Actuator {
  readonly write: (intensity: number, durationUs: number) => unknown
  readonly stop: () => unknown
}
export interface OutputOptions {
  readonly sourceEpoch: number
  readonly channel: string
  readonly catalog?: Catalog
  readonly gain?: number
  readonly actuator?: Actuator
  readonly authorize: (id: string) => boolean
  readonly onFailure?: (problem: EngineIssue) => void
}
export interface Output {
  readonly advance: (throughUs: number) => Result<number>
  readonly play: (effect: Effect) => Result<number>
  readonly stop: (id?: string) => Result<number>
  readonly close: () => Result<number>
  readonly supported: boolean
}

const failure = (code: string) => issue('feedback.' + code, { phase: 'effect' })
const end = (effect: Effect) => effect.startUs + effect.durationUs

/** Open one device output. The host owns time and explicitly advances all pattern edges. */
export function output(options: OutputOptions): Output {
  const { channel, sourceEpoch, gain = 1, actuator, authorize, onFailure } = options
  const descriptor = (options.catalog ?? catalog)[channel]
  if (
    descriptor?.direction !== 'output' ||
    descriptor.type !== 'scalar' ||
    !Number.isFinite(gain) ||
    gain < 0 ||
    !Number.isSafeInteger(sourceEpoch) ||
    sourceEpoch < 1
  )
    throw new RangeError('feedback.channel')
  const pending = new Map<string, Effect>()
  let now = 0,
    current = 0,
    closed = false,
    until = 0
  function report() {
    const problem = failure('failed')
    onFailure?.(problem)
    return err(problem)
  }
  function write(value: number, next: number): Result<number> {
    if (value === current && (value === 0 || until === next)) return ok(value)
    if (!actuator) return err(failure('unsupported'))
    try {
      const response = value === 0 ? actuator.stop() : actuator.write(value, next - now)
      if (response === false) return report()
      current = value
      until = next
      if (response && typeof response === 'object' && 'then' in response) {
        void Promise.resolve<unknown>(response).then((result) => {
          if (result === false) report()
        }, report)
      }
      return ok(current)
    } catch {
      return report()
    }
  }
  function apply(): Result<number> {
    let peak = 0,
      until = 0
    for (const [key, entry] of pending) {
      if (end(entry) <= now || !authorize(key)) {
        pending.delete(key)
        continue
      }
      if (entry.startUs > now) continue
      const value = Math.min(1, entry.intensity * gain)
      if (value > peak) {
        peak = value
        until = end(entry)
      } else if (value === peak) until = Math.max(until, end(entry))
    }
    return write(peak, until)
  }
  function advance(throughUs: number): Result<number> {
    if (closed) return err(failure('closed'))
    if (!Number.isSafeInteger(throughUs) || throughUs < now) return err(failure('order'))
    const due = new Set<number>([throughUs])
    for (const entry of pending.values()) {
      for (const t of [entry.startUs, end(entry)]) if (t > now && t <= throughUs) due.add(t)
    }
    for (const t of [...due].sort((a, b) => a - b)) {
      now = t
      const r = apply()
      if (!r.ok) return r
    }
    return ok(current)
  }
  function play(effect: Effect): Result<number> {
    if (closed) return err(failure('closed'))
    if (effect.sourceEpoch !== sourceEpoch) return err(failure('generation'))
    if (!actuator) return err(failure('unsupported'))
    if (
      !effect.id ||
      !Number.isSafeInteger(effect.startUs) ||
      effect.startUs < now ||
      !Number.isSafeInteger(effect.durationUs) ||
      effect.durationUs <= 0 ||
      !Number.isSafeInteger(end(effect)) ||
      !Number.isFinite(effect.intensity) ||
      effect.intensity < 0 ||
      effect.intensity > 1
    )
      return err(failure('invalid'))
    if (!authorize(effect.id)) return err(failure('forbidden'))
    if (pending.has(effect.id)) return err(failure('duplicate'))
    pending.set(effect.id, { ...effect })
    const result = apply()
    if (!result.ok) pending.delete(effect.id)
    return result
  }
  function stop(id?: string) {
    if (id === undefined) pending.clear()
    else pending.delete(id)
    return apply()
  }
  return Object.freeze({
    play,
    stop,
    advance,
    supported: !!actuator,
    close() {
      closed = true
      return stop()
    },
  })
}

/** Start or schedule a single effect on a bound output. */
export function play(target: Output, effect: Effect): Result<number> {
  return target.play(effect)
}
/** Cancel one effect, or every effect on this output. */
export function stop(target: Output, id?: string): Result<number> {
  return target.stop(id)
}

interface DualRumble {
  playEffect(
    name: 'dual-rumble',
    params: { duration: number; strongMagnitude: number; weakMagnitude: number },
  ): unknown
  reset(): unknown
}
/** Bind standard gamepad dual rumble without probing the host during compilation. */
export function gamepad(motor: DualRumble): Actuator {
  return {
    write: (value, duration) =>
      motor.playEffect('dual-rumble', {
        duration: Math.ceil(duration / 1000),
        strongMagnitude: value,
        weakMagnitude: value,
      }),
    stop: () => motor.reset(),
  }
}
/** Bind an XR pulse actuator. */
export function pulse(motor: { pulse: (intensity: number, duration: number) => unknown }): Actuator {
  return {
    write: (value, duration) => motor.pulse(value, Math.ceil(duration / 1000)),
    stop: () => motor.pulse(0, 0),
  }
}
/** Bind on/off vibration, where intensity is binary and zero cancels. */
export function mobile(vibrate: (durationMs: number) => unknown): Actuator {
  return { write: (_, duration) => vibrate(Math.ceil(duration / 1000)), stop: () => vibrate(0) }
}
