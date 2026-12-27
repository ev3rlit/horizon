import { lastSimulationTick } from '../chrono/ticks.js'
import { EngineFault, issue } from '../result.js'
import type { ClockPolicy } from './definition.js'

// Compute the deadline from the epoch. Rounding each 1/60 second adds
// 20 microseconds every second and drifts relative to the 30 Hz clock.
export function deadline(step: number, hz: number) {
  return Math.floor(step / hz) * 1e6 + Math.round(((step % hz) * 1e6) / hz)
}
type Epoch = Readonly<{ step: number; tick: number }>
export function atRate(step: number, hz: number, epoch?: Epoch) {
  return epoch ? epoch.tick + deadline(step - epoch.step, hz) : deadline(step, hz)
}

// Convert simulation seconds to us, or wall-clock ms to ns. An integer
// interval can multiply back just below its original value (e.g. 249 us).
// Only remove conversion error on an exact round trip, preserving fractions.
export function millionths(value: number) {
  const scaled = value * 1e6
  const whole = Math.round(scaled)
  return value === whole / 1e6 ? whole : scaled
}

export function interval(seconds: number) {
  const raw = Number.isFinite(seconds) ? millionths(seconds) : NaN
  const dt = Math.round(raw)
  if (!Number.isSafeInteger(dt) || seconds < 0 || dt > lastSimulationTick)
    throw new EngineFault(issue('world.time', { kind: 'rejection', path: ['seconds'] }))
  return raw
}

/** Elapsed is the funded simulation time in integer microseconds. Position
 * is the last committed instant. Never pay back pauses or hidden intervals. */
export class WorldClock {
  steps = 0
  elapsed = 0
  position = 0
  discarded = 0
  visible = true
  deferred = 0
  fraction = 0
  submicro = 0
  epoch?: Epoch
  constructor(public policy: ClockPolicy) {}
  copy() {
    return Object.assign(new WorldClock(this.policy), this)
  }
  /** Reprice future steps only. A rate change never rewinds simulation time.
   * Keep whole microseconds of funded time, retire sub-unit conversion carry
   * when its scale changes. Manual sources cannot inherit automatic debt. */
  configure(next: ClockPolicy) {
    if (next.hz !== this.policy.hz || next.mode !== this.policy.mode) {
      this.epoch =
        this.steps && (next.mode === 'fixed' || next.source === 'manual')
          ? { step: this.steps, tick: this.position }
          : undefined
    }
    if (next.scale !== this.policy.scale) this.fraction = 0
    this.policy = next
  }
  // Only the phase within one second matters. Large step counters on a
  // variable clock could otherwise overflow an absolute fixed-rate deadline.
  private span(count: number) {
    const hz = this.policy.hz
    const phase = (this.steps - (this.epoch?.step ?? 0)) % hz
    return deadline(phase + count, hz) - deadline(phase, hz)
  }
  canStep(count: number) {
    return this.span(count) <= lastSimulationTick - this.elapsed
  }
  /** Project a manual step group on a scratch clock without running a game. */
  projectSteps(count: number) {
    const delta = this.span(count)
    this.steps += count
    this.elapsed += delta
    this.position += delta
  }
  target(manual = false) {
    if (this.policy.mode === 'fixed') return atRate(this.steps + 1, this.policy.hz, this.epoch)
    return manual ? this.position + this.span(1) : this.elapsed
  }
  get due() {
    return this.policy.mode === 'variable' ? this.position < this.elapsed : this.target() <= this.elapsed
  }
  add(raw: number) {
    // A renderer may supply 1/120 second each time. Discarding the fractional
    // input on every call would miss the 500th tick after 1,000 frames.
    const exact = raw + this.submicro
    const delta = Math.round(exact)
    let dt = delta,
      fraction = this.fraction
    if (this.policy.scale !== 1) {
      // Carry fractional microseconds across calls, including decimal time scales.
      const units = BigInt(delta) * BigInt(Math.round(this.policy.scale * 1e6)) + BigInt(this.fraction)
      dt = Number(units / 1000000n)
      fraction = Number(units % 1000000n)
    }
    if (this.elapsed + dt > lastSimulationTick) throw new EngineFault(issue('world.time'))
    this.submicro = exact - delta
    this.elapsed += dt
    this.fraction = fraction
  }
  commit(manual: boolean) {
    const target = this.target(manual)
    if (manual) this.elapsed += target - this.position
    this.position = target
    this.steps++
  }
  discard() {
    if (!this.due) return
    // This diagnostic can outlive many independent clock ranges.
    this.discarded = Math.min(Number.MAX_SAFE_INTEGER, this.discarded + (this.elapsed - this.position))
    this.elapsed = this.position
  }
  save() {
    const { steps, elapsed, discarded, visible, deferred, fraction, submicro } = this
    return {
      steps,
      elapsed,
      discarded,
      visible,
      deferred,
      fraction,
      submicro,
      ...(this.epoch && { epoch: { ...this.epoch } }),
    }
  }
}
