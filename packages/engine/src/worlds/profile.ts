import type { WorldHandle } from './runtime.js'

// Only durations are sampled. Keep identifiers in the trace and outside
// metric dimensions. Both histories have fixed per-instance memory bounds.
class Durations {
  private readonly recent: number[] = []
  private count = 0
  private totalMs = 0
  record(start: number) {
    const duration = performance.now() - start
    this.recent[this.count++ % 256] = duration
    this.totalMs += duration
  }
  inspect() {
    const sorted = this.recent.slice().sort((a, b) => a - b)
    const percentile = (p: number) => sorted[Math.ceil(sorted.length * p) - 1] ?? 0
    return {
      count: this.count,
      totalMs: this.totalMs,
      samples: sorted.length,
      p50Ms: percentile(0.5),
      p95Ms: percentile(0.95),
      p99Ms: percentile(0.99),
      maxMs: percentile(1),
    }
  }
}

export type WorldTrace = Readonly<{
  world: WorldHandle
  tick: number
  kind: 'lifecycle' | 'input' | 'output' | 'error'
  name: string
  scene?: string
}>

export class Profile {
  private readonly log: WorldTrace[] = []
  private cursor = 0
  readonly ticks = new Durations()
  readonly frames = new Durations()
  accepted = 0
  outputs = 0
  errors = 0
  constructor(private world: WorldHandle) {}
  record(tick: number, kind: WorldTrace['kind'], name: string, scene?: string) {
    if (kind === 'output') this.outputs++
    if (kind === 'input') this.accepted++
    if (kind === 'error') this.errors++
    this.log[this.cursor] = Object.freeze({
      world: this.world,
      tick,
      kind,
      name,
      ...(scene && { scene }),
    })
    this.cursor = (this.cursor + 1) % 128
  }
  save() {
    return { accepted: this.accepted, outputs: this.outputs, errors: this.errors, trace: this.trace() }
  }
  restore(saved: ReturnType<Profile['save']>) {
    this.log.length = this.cursor = this.accepted = this.outputs = this.errors = 0
    for (const item of saved.trace) this.record(item.tick, item.kind, item.name, item.scene)
    this.accepted = saved.accepted
    this.outputs = saved.outputs
    this.errors = saved.errors
  }
  trace() {
    return [...this.log.slice(this.cursor), ...this.log.slice(0, this.cursor)]
  }
}
