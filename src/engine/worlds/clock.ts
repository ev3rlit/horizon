import { lastSimulationTick, ticks } from '../chrono/ticks.js'
import { EngineFault, issue } from '../result.js'
import type { ClockPolicy } from './definition.js'

// Compute the deadline from the epoch. Rounding each 1/60 second adds
// 20 microseconds every second and drifts relative to the 30 Hz clock.
export function deadline(step: number, hz: number) {
  return Math.floor(step / hz) * 1e6 + Math.round(((step % hz) * 1e6) / hz)
}
export function interval(seconds: number) {
  const dt = ticks(seconds)
  if (!Number.isSafeInteger(dt) || seconds < 0 || dt > lastSimulationTick)
    throw new EngineFault(issue('world.time', { kind: 'rejection', path: ['seconds'] }))
  return dt
}
export class WorldClock {
  steps = 0
  elapsed = 0
  constructor(readonly policy: ClockPolicy) {}
  get next() {
    return deadline(this.steps + 1, this.policy.hz)
  }
  get due() {
    return this.next <= this.elapsed
  }
  add(delta: number) {
    const target = this.elapsed + this.policy.scale * delta
    if (target > lastSimulationTick) throw new EngineFault(issue('world.time'))
    this.elapsed = target
  }
  commit(manual: boolean) {
    if (manual) this.elapsed += this.next - deadline(this.steps, this.policy.hz)
    this.steps++
  }
  save() {
    return { steps: this.steps, elapsed: this.elapsed }
  }
}
