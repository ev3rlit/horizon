import { parallel, runtime, sequence, snapshot, world } from 'everlight-engine'
import type { AsyncWorldSession, WorldSessionOptions, WorldData } from 'everlight-engine/worlds'
import { villageDriver } from './driver'
import { baseline, original, project, settlement, type Branch } from './laboratory'
import { hz, initial, type Decision } from './settlement'

type LabSnapshot = {
  resume: Awaited<ReturnType<AsyncWorldSession['checkpoint']>>
  splitTick: number
  interest: number[]
  controls: { id: string; paused: boolean; choiceKey?: number }[]
}
type Frame = { id: string; generation: number; state: Branch['state']; tick: number; log: Decision[] }
type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown }
function value<T>(result: Outcome<T>) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
let plan: runtime.Plan | undefined
/** The display owns only published projections. The selected world owners run the decisions. */
export class ResidentLaboratory {
  worlds: Branch[] = []
  saved?: { clock: { steps: number } }
  private closed = false
  private revision = 0
  private interest: number[] = [0]
  private constructor(
    readonly session: AsyncWorldSession,
    public splitTick: number,
  ) {}
  static async open(options: WorldSessionOptions, splitTick = 30 * hz) {
    const session = await runtime.runAsync((plan ??= runtime.compile(project)), {
      ...options,
      driver: villageDriver,
    })
    return this.attach(session, splitTick, !!options.resume)
  }
  /** Apply the same display and controller logic to an externally opened session. */
  static async attach(session: AsyncWorldSession, splitTick = 30 * hz, restoring = false) {
    const lab = new ResidentLaboratory(session, splitTick)
    try {
      lab.worlds = session.execution().owners.map(({ world: handle }) => ({
        handle,
        state: initial(),
        log: [],
        tick: 0,
        paused: false,
      }))
      if (lab.worlds[0].handle.id !== original.id) lab.saved = { clock: { steps: splitTick } }
      if (restoring) {
        // Reload each owner's history once. Normal map projections omit it.
        lab.interest = lab.worlds.map((_, i) => i)
        await lab.round(false, true, true)
        if (lab.saved) lab.interest = []
      } else await lab.select([0])
      return lab
    } catch (error) {
      await session.close()
      throw error
    }
  }
  // Pauses and pending user choices belong to the display. Simulation state and
  // the decision history remain exclusively in the world checkpoint.
  async checkpoint(): Promise<LabSnapshot> {
    const controls = this.worlds.map(({ handle, paused, choiceKey }) => ({
      id: handle.id,
      paused,
      choiceKey,
    }))
    const interest = this.interest.slice()
    const splitTick = this.saved?.clock.steps ?? this.splitTick
    return { resume: await this.session.checkpoint(), splitTick, interest, controls }
  }
  static async restore(saved: LabSnapshot, options: Omit<WorldSessionOptions, 'resume'>) {
    const lab = await this.open({ ...options, resume: saved.resume }, saved.splitTick)
    try {
      const controls = new Map(saved.controls.map((c) => [c.id, c]))
      if (controls.size !== lab.worlds.length) throw Error('Invalid village controls')
      for (const b of lab.worlds) {
        const control = controls.get(b.handle.id)
        if (!control) throw Error('Missing village controls')
        b.paused = control.paused
        b.choiceKey = control.choiceKey
      }
      await lab.select(saved.interest)
      return lab
    } catch (error) {
      await lab.close()
      throw error
    }
  }
  get tick() {
    return Math.max(...this.worlds.map((b) => b.tick))
  }
  async split(count = 100, control = false) {
    if (this.saved || !Number.isInteger(count) || count < 1 || count > 4096)
      throw RangeError('Invalid split')
    const tick = this.tick
    const copies = Array.from({ length: count }, (_, i) =>
      snapshot.restore(baseline, world.instance('Village' + (i + 1), settlement.id)),
    )
    value(
      await this.session.dispatch({
        verb: 'execute',
        operation: sequence(
          snapshot.capture(original, baseline.id),
          parallel(copies),
          world.dispose(original),
        ),
      }),
    )
    const handles = new Map(this.session.execution().owners.map(({ world: h }) => [h.id, h]))
    this.saved = { clock: { steps: tick } }
    this.worlds = copies.map((_, i) => ({
      handle: handles.get('Village' + (i + 1))!,
      state: initial(),
      tick,
      log: [],
      paused: false,
      choiceKey: control ? 0 : i + 1,
    }))
    await this.select([])
  }
  async pause(index: number, on: boolean) {
    const b = this.worlds[index]
    if (on === b.paused) return
    const target = world.ref(b.handle.id, b.handle.generation)
    value(
      await this.session.dispatch({
        verb: 'execute',
        operation: on ? world.pause(target) : world.resume(target),
      }),
    )
    b.paused = on
  }
  async select(indices: number[]) {
    this.interest = indices.slice()
    this.revision++
    await this.round(false)
  }
  async advance(count = 1) {
    for (let i = 0; i < count && !this.closed; i++) {
      await this.round(true)
      if (!this.saved && this.tick >= this.splitTick) await this.split()
    }
  }
  private async round(step: boolean, retry = true, restoring = false): Promise<void> {
    if (this.closed) return
    const revision = this.revision
    const shown = this.interest.length ? this.interest.map((i) => this.worlds[i]) : this.worlds
    const active = step ? this.worlds.filter((b) => !b.paused) : []
    const inputs: Record<string, WorldData> = {}
    for (const b of active) if (b.choiceKey !== undefined) inputs[b.handle.id] = b.choiceKey
    const response = await this.session.drive({
      targets: active.map((b) => b.handle),
      inputs,
      projection: {
        name: this.interest.length ? 'detail' : 'maps',
        targets: shown.map((b) => b.handle),
      },
    })
    if (this.closed) return
    const result = value(response)
    const branches = new Map(this.worlds.map((b) => [b.handle.id, b]))
    for (const row of result.rows) {
      const b = branches.get(row.world.id)!
      b.tick = row.steps
      b.choiceKey = undefined
    }
    for (const item of result.records) {
      const { id, decision } = item as { id: string; decision: Decision }
      const b = branches.get(id)!
      if (b.log.length < 512) b.log.push(decision)
    }
    if (revision !== this.revision) return
    const frames = result.shown as readonly Frame[]
    if (!this.accept(revision, shown, frames, restoring)) {
      if (retry) return await this.round(false, false, restoring)
      throw Error('Stale village display')
    }
  }
  private accept(revision: number, shown: Branch[], frames: readonly Frame[], restoring: boolean) {
    if (this.closed || this.revision !== revision || frames.length !== shown.length) return false
    if (
      shown.some(
        ({ handle, tick }, i) =>
          frames[i]?.id !== handle.id ||
          frames[i].generation !== handle.generation ||
          (!restoring && frames[i].tick !== tick),
      )
    )
      return false
    for (const [i, b] of shown.entries()) {
      b.state = frames[i].state
      b.tick = frames[i].tick
      if (this.interest.length) b.log = frames[i].log.slice()
    }
    return true
  }
  async close() {
    this.closed = true
    this.revision++
    await this.session.close()
  }
}
