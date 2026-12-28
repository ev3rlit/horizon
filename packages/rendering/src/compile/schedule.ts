import { freeze, same } from '../ir/data'
import { attempt, type Result } from '../engine'
import { fail } from '../ir/fault'
import type { Id, InputValue, Plan, Texture } from '../ir/types'
import {
  factsOf,
  type CycleFacts,
  type PassFacts,
  type PlanFacts,
  type ReadFacts,
  type ResourceFacts,
  type WriteFacts,
} from './facts'
import { isPlain } from './cycles'
import { orderFrequencies, type FrequencyOrder } from './frequency'
import { overlaps, type Part } from './access'
import { loadRule } from './plan'
import { checkSize, mipExtent, required, resourceSizes, type Inputs } from './size'
import type {
  Box,
  Captured,
  CycleDecision,
  CycleState,
  FrameRequest,
  PassState,
  PassStep,
  ResourceSize,
  ResourceState,
  ScheduledFrame,
  ScheduleState,
  Step,
  StepRead,
  StepTarget,
  StoredResult,
} from './types'

const idle: CycleState = {
  part: 0,
  tick: null,
  captured: null,
  completed: null,
  ran: [],
  blend: 0,
  waiting: 0,
}

/** Starts scheduling a plan. With the state of an earlier plan, resources and cycles that both
 * plans declare in the same way keep their contents, so the host has to keep their storage. */
export function createSchedule(plan: Plan, previous?: ScheduleState): ScheduleState {
  const facts = factsOf(plan)
  const resources: Record<Id, ResourceState> = {}
  const cycles: Record<Id, CycleState> = {}
  if (previous) {
    const before = factsOf(previous.plan)
    for (const [id, item] of facts.resources) {
      const old = before.resources.get(id)
      const state = previous.resources[id]
      if (old && state && same(old.resource, item.resource) && same(old.storage, item.storage))
        resources[id] = state
    }
    for (const [id, item] of facts.cycles) {
      const old = before.cycles.get(id)
      const passes = (all: PlanFacts, of: CycleFacts) =>
        of.members.map((i) => all.passes[i].planned.pass)
      const kept = item.makes.every((made) => resources[made])
      if (old && kept && same(old.cycle, item.cycle) && same(passes(before, old), passes(facts, item)))
        cycles[id] = previous.cycles[id]
      else
        for (const made of item.makes)
          if (resources[made]) resources[made] = { ...resources[made], work: null, source: null }
    }
  }
  return freeze({
    plan,
    frame: previous?.frame ?? null,
    cut: previous?.cut ?? 0,
    resources,
    cycles: Object.fromEntries([...facts.cycles.keys()].map((id) => [id, cycles[id] ?? idle])),
  })
}

/** Decides what one frame runs, on which copies, and what the next frame starts from. It is a
 * pure function: the same states and requests give the same steps. */
export function scheduleFrame(state: ScheduleState, request: FrameRequest): ScheduledFrame {
  return new Frame(state, request).run()
}

/** The host can submit world cycles before their readers, sharing one budget across views. */
export type FrameSelection = Readonly<{
  phase: 'shared' | 'view'
  sequence: number
  shared: ReadonlySet<Id>
  demanded: ReadonlySet<Id>
  held: ReadonlySet<Id>
}>

/** Checks demand without allocating storage, stepping a cycle or spending a budget. */
export function frameDemand(state: ScheduleState, request: FrameRequest) {
  return new Frame(state, request).probe()
}

/** Schedules one phase from the same immutable state that scheduleFrame accepts. */
export function schedulePhase(state: ScheduleState, request: FrameRequest, selection: FrameSelection) {
  return new Frame(state, request, selection).run()
}

/** Decides one frame like `scheduleFrame` and returns a Result. */
export const scheduleFrameResult = (
  state: ScheduleState,
  request: FrameRequest,
): Result<ScheduledFrame> => attempt(() => scheduleFrame(state, request), 'runtime', 'render.schedule')

type Working = {
  readonly facts: ResourceFacts
  size: ResourceSize
  results: readonly StoredResult[]
  work: { copy: number; scale: number } | null
  source: number | null
  revision: number
  changed: boolean
  /** Set once a cycle has shown its new result in this frame. */
  published: boolean
}
type Running = {
  readonly facts: CycleFacts
  state: CycleState
  captured: Captured
  /** Parts [from, to) run in this frame. */
  from: number
  to: number
  completes: boolean
}

const equalValues = (a: InputValue | undefined, b: InputValue | undefined): boolean => {
  if (typeof a !== 'object' || typeof b !== 'object') return Object.is(a, b)
  return a.length === b.length && a.every((item, i) => Object.is(item, b[i]))
}
// Hosts reuse their arrays, so a value that has to last longer than the frame is copied.
const keep = (value: InputValue): InputValue => (typeof value === 'object' ? value.slice() : value)

class Frame {
  private readonly facts: PlanFacts
  private readonly inputs: Inputs
  private readonly levers: Readonly<Record<Id, number>>
  private readonly resources = new Map<Id, Working>()
  private readonly states = new Map<Id, CycleState>()
  private readonly running = new Map<Id, Running>()
  private readonly decisions = new Map<Id, CycleDecision>()
  private order?: FrequencyOrder
  private readonly cut: number
  private readonly steps: Step[] = []
  /** Plain passes that did run in this frame. */
  private readonly ran = new Set<number>()
  /** Places filled by a clear because the pass that should write them was skipped. */
  private readonly filled = new Set<string>()

  constructor(
    private readonly state: ScheduleState,
    private readonly request: FrameRequest,
    private readonly selection?: FrameSelection,
  ) {
    this.facts = factsOf(state.plan)
    this.inputs = request.inputs ?? {}
    this.check()
    this.levers = this.readLevers()
    this.cut = request.cut ? request.frame : state.cut
    this.prepare()
  }

  private check() {
    const { frame, time, delta, sizes, budget } = this.request
    const last = this.state.frame
    const reject = (field: string, message: string) =>
      fail('frame', [field], message, { frame, time, delta, last, sizes, budget }, 'runtime')
    if (!Number.isInteger(frame) || frame < 0 || (last !== null && frame <= last))
      reject('frame', `Frame numbers are whole and grow, but ${frame} follows ${last ?? 'nothing'}`)
    if (
      this.request.sequence !== undefined &&
      (!Number.isSafeInteger(this.request.sequence) || this.request.sequence < 0)
    )
      reject('sequence', 'A display sequence must be a nonnegative integer')
    if (!Number.isFinite(time)) reject('time', 'The time of a frame must be a finite number')
    if (!Number.isFinite(delta) || delta < 0)
      reject('delta', 'The time step of a frame cannot be negative')
    for (const [name, size] of Object.entries(sizes))
      if (!size.every((edge) => Number.isInteger(edge) && edge > 0))
        reject('sizes', `The ${name} size must be two whole numbers above 0`)
    if (budget !== undefined && (!Number.isInteger(budget) || budget < 0))
      reject('budget', 'A budget is a whole number of cycle parts')
    if (
      this.request.cycleOrder !== undefined &&
      !['paced', 'dependency'].includes(this.request.cycleOrder)
    )
      reject('cycleOrder', 'Cycle order must be paced or dependency')
  }

  private readLevers(): Record<Id, number> {
    const given = this.request.levers ?? {}
    const known = new Map(this.state.plan.levers.map((lever) => [lever.id, lever]))
    const values: Record<Id, number> = {}
    for (const lever of known.values()) values[lever.id] = lever.initial
    for (const [id, value] of Object.entries(given)) {
      const lever = known.get(id)
      if (!lever)
        fail(
          'lever',
          ['levers', id],
          `The plan has no lever ${id}`,
          { lever: id, known: [...known.keys()] },
          'runtime',
        )
      const [low, high] = [Math.min(...lever.levels), Math.max(...lever.levels)]
      if (!(value >= low && value <= high))
        fail(
          'lever',
          ['levers', id],
          `Lever ${id} goes from ${low} to ${high}`,
          { lever: id, value: String(value) },
          'runtime',
        )
      values[id] = value
    }
    return values
  }

  /** Brings sizes up to date and drops everything whose storage does not fit any more. */
  private prepare() {
    const { plan, declared, resources, cycles } = this.facts
    const wanted = [...resources.values()].map((item) => item.resource)
    const { sizes: surface, external } = this.request
    const sizes = resourceSizes(declared, surface, this.inputs, wanted, external)
    const lost = new Set<Id>(this.request.lost)
    for (const [id, facts] of resources) {
      const size = sizes[id]
      const old = this.state.resources[id]
      if (size.kind === 'texture' && !same(old?.size, size))
        checkSize(facts.resource as Texture, size, plan.capabilities)
      // A buffer that changes its length keeps its content, because hosts copy it over.
      const reset = !old || lost.has(id) || (size.kind === 'texture' && !same(old.size, size))
      const kept = !reset && !facts.shared && (facts.cycle || facts.carried || facts.storage.keep > 0)
      if (reset) lost.add(id)
      this.resources.set(id, {
        facts,
        size,
        // Persistent content exists before anyone writes it: new storage holds zeros.
        results: kept ? old.results : reset && facts.carried ? [this.stored(0, 1, -1)] : [],
        work: kept ? old.work : null,
        source: kept ? old.source : null,
        revision: (old?.revision ?? 0) + (reset ? 1 : 0),
        changed: false,
        published: false,
      })
    }
    for (const [id, facts] of cycles) {
      let state = this.state.cycles[id] ?? idle
      if (facts.makes.some((made) => lost.has(made))) state = idle
      else if (state.part > 0 && facts.outside.some((used) => lost.has(used)))
        state = { ...state, part: 0, tick: null }
      if (state.part === 0)
        for (const made of facts.makes) {
          const item = this.resources.get(made)!
          item.work = null
          item.source = null
        }
      this.states.set(id, state)
    }
  }
  private stored(copy: number, scale: number, frame = this.request.frame): StoredResult {
    return { copy, frame, time: this.request.time, scale }
  }

  run(): ScheduledFrame {
    this.decide()
    const passes = this.facts.passes.map((pass) => ({
      pass: pass.planned.pass.id,
      state: this.runPass(pass),
    }))
    if (this.selection?.phase !== 'shared')
      for (const item of this.resources.values()) if (!item.facts.cycle) this.publish(item)
    const entries = [...this.resources]
    const { frame } = this.request
    const decisions: CycleDecision[] = []
    for (const cycle of this.state.plan.cycles) {
      const decision = this.decisions.get(cycle.id)
      if (decision) decisions.push(decision)
      else if (!this.facts.cycles.has(cycle.id) && this.selection?.phase !== 'shared') {
        // Plain every-frame cycles run as ordinary passes, outside the split work budget.
        const ran = this.facts.passes.some(
          (p) => p.planned.pass.cycle === cycle.id && this.ran.has(p.index),
        )
        decisions.push({
          id: cycle.id,
          update: 'everyFrame',
          reason: 'everyFrame',
          parts: ran ? 1 : 0,
          charged: 0,
          part: 0,
          tick: null,
          completed: ran ? (this.request.sequence ?? frame) : null,
        })
      }
    }
    return freeze({
      decisions,
      steps: this.steps,
      passes,
      sizes: Object.fromEntries(entries.map(([id, item]) => [id, item.size])),
      current: Object.fromEntries(entries.map(([id, item]) => [id, item.results[0]?.copy ?? 0])),
      state: {
        plan: this.state.plan,
        frame,
        cut: this.cut,
        resources: Object.fromEntries(
          entries.map(([id, { size, results, work, source, revision, changed }]) => [
            id,
            { size, results, work, source, revision: revision + (changed ? 1 : 0) },
          ]),
        ),
        cycles: Object.fromEntries(this.states),
      },
    })
  }

  // -------------------------------------------------------------- which cycles run

  private live(): Captured {
    const { frame, time } = this.request
    return { frame, time, inputs: this.inputs, levers: this.levers, revisions: {} }
  }
  private capturedBy(pass: PassFacts): Captured {
    const running = pass.cycle && this.running.get(pass.cycle.cycle.id)
    return running ? running.captured : this.live()
  }

  probe() {
    const { due, held } = this.demand()
    return { due, held, sizes: Object.fromEntries([...this.resources].map(([id, r]) => [id, r.size])) }
  }

  private demand() {
    const cycles = [...this.facts.cycles.values()].sort((a, b) => a.members[0] - b.members[0])
    const due = new Set<Id>()
    for (const cycle of cycles) if (this.isDue(cycle)) due.add(cycle.cycle.id)
    this.spreadDemand(cycles, due)
    const held = new Set<Id>()
    for (const cycle of cycles)
      if (this.states.get(cycle.cycle.id)!.part > 0) for (const id of cycle.outside) held.add(id)
    return { cycles, due, held }
  }

  private decide() {
    const { cycles, due, held } = this.demand()
    const selection = this.selection
    if (selection?.phase === 'shared') {
      for (const id of selection.demanded) due.add(id)
      for (const id of selection.held) held.add(id)
    }
    for (const {
      cycle: { id, update },
    } of cycles) {
      if (selection && selection.shared.has(id) !== (selection.phase === 'shared')) {
        due.delete(id)
        continue
      }
      const state = this.states.get(id)!
      this.decisions.set(id, {
        id,
        update: update.kind,
        reason: 'fresh',
        parts: 0,
        charged: 0,
        part: state.part,
        tick: state.tick,
        completed: state.completed?.sequence ?? state.completed?.frame ?? null,
      })
    }

    const { frame, time, delta } = this.request
    let budget = this.request.budget ?? Infinity
    const waiting = (cycle: CycleFacts) => this.states.get(cycle.cycle.id)!.waiting
    const first = (cycle: CycleFacts) => !this.states.get(cycle.cycle.id)!.completed
    // Whoever has waited longest goes first, so a small budget starves nobody.
    const queue = cycles
      .filter((cycle) => due.has(cycle.cycle.id))
      .sort(
        (a, b) =>
          Number(first(b)) - Number(first(a)) || waiting(b) - waiting(a) || a.members[0] - b.members[0],
      )
    if (this.request.cycleOrder === 'dependency' && selection?.phase !== 'shared')
      this.order = orderFrequencies(this.facts, this.decisions, this.states, queue, (cycle) => {
        const { completed } = this.states.get(cycle.cycle.id)!
        if (!completed) return 0
        // First unserved boundary after capture, on the same clock as isDue.
        // A rate change can itself make a cycle due before the next boundary.
        const hz = this.hertz(cycle, this.levers)!
        return Math.min(time, (tickOf(completed.time, hz) + 1) / hz)
      })
    for (const cycle of queue) {
      const { id } = cycle.cycle
      const state = this.states.get(id)!
      const total = cycle.parts.length
      const starts = state.part === 0
      const rate = this.hertz(cycle, starts ? this.levers : state.captured!.levers)
      const tick = starts ? (rate === null ? null : tickOf(time, rate)) : state.tick
      let to = total
      const plain = isPlain(cycle.cycle)
      if (state.completed) {
        // A cycle advances one part per frame, and more when it would miss its period. By the
        // next frame it should be as far as that frame is into the period.
        const behind =
          rate === null || tick === null ? 0 : Math.ceil(((time + delta) * rate - tick) * total - 1e-6)
        const dependencies = this.order?.get(cycle)
        if (!dependencies) to = Math.min(total, Math.max(state.part + 1, behind))
        // A later release of the producer cannot overtake an older reader.
        const pending =
          starts &&
          budget > 0 &&
          dependencies?.some(
            (source) => due.has(source.cycle.id) && !this.running.get(source.cycle.id)?.completes,
          )
        if (pending) to = 0
        // Publishing now would change what another cycle has begun to read.
        const blocked = cycle.makes.some((id) => held.has(id))
        if (blocked) to = Math.min(to, total - 1)
        if (!plain) to = Math.min(to, state.part + budget)
        if (to <= state.part) {
          this.decisions.set(id, {
            ...this.decisions.get(id)!,
            reason: pending ? 'producer' : blocked && state.part === total - 1 ? 'reader' : 'budget',
          })
          this.states.set(id, { ...state, waiting: state.waiting + 1 })
          continue
        }
        if (!plain) budget -= to - state.part
        if (dependencies && starts && to < total)
          for (const resource of cycle.outside) held.add(resource)
      }
      const captured = starts ? { ...this.live(), inputs: this.capture(cycle) } : state.captured!
      this.decisions.set(id, {
        ...this.decisions.get(id)!,
        reason: !state.completed && !plain ? 'first' : starts ? cycle.cycle.update.kind : 'continue',
        parts: to - state.part,
        charged: state.completed && !plain ? to - state.part : 0,
        tick,
        part: to === total ? 0 : to,
        completed:
          to === total
            ? (this.request.sequence ?? frame)
            : (state.completed!.sequence ?? state.completed!.frame),
      })
      this.running.set(id, {
        facts: cycle,
        state: { ...state, tick, ran: starts ? [] : state.ran },
        captured,
        from: state.part,
        to,
        completes: to === total,
      })
    }
    for (const running of this.running.values()) {
      const { facts, captured, from, to, completes, state } = running
      if (from === 0)
        running.captured = {
          ...captured,
          revisions: Object.fromEntries(facts.outside.map((id) => [id, this.revisionAfter(id)])),
        }
      const rate = this.hertz(facts, running.captured.levers)
      // Without a period, the next result is about as far away as this one was.
      const built = facts.parts.length > 1 ? time - running.captured.time + delta : 0
      this.states.set(facts.cycle.id, {
        part: completes ? 0 : to,
        tick: state.tick,
        captured: completes ? null : running.captured,
        completed: completes
          ? {
              ...running.captured,
              frame,
              ...(this.request.sequence !== undefined && { sequence: this.request.sequence }),
            }
          : state.completed,
        ran: [],
        blend: completes ? (rate === null ? Math.max(0, built) : 1 / rate) : state.blend,
        waiting: 0,
      })
    }
  }

  private hertz(cycle: CycleFacts, levers: Readonly<Record<Id, number>>): number | null {
    const { update } = cycle.cycle
    if (update.kind !== 'frequency') return null
    return cycle.rate ? levers[cycle.rate.id] : update.hertz
  }
  private capture(cycle: CycleFacts): Record<Id, InputValue> {
    const values: Record<Id, InputValue> = {}
    for (const id of cycle.inputs) if (Object.hasOwn(this.inputs, id)) values[id] = keep(this.inputs[id])
    return values
  }

  /** Whether a cycle runs in this frame for a reason other than demand. */
  private isDue(facts: CycleFacts): boolean {
    const { update, id } = facts.cycle
    const state = this.states.get(id)!
    if (state.part > 0) return true
    if (update.kind === 'onDemand') return false
    if (!state.completed || update.kind === 'everyFrame') return true
    if (update.kind === 'once') return false
    if (update.kind === 'frequency')
      return tickOf(this.request.time, this.hertz(facts, this.levers)!) !== state.tick
    const before = state.completed.inputs
    return update.inputs.some(
      (input) => !equalValues(required(input, this.inputs, ['cycles', id, 'update']), before[input]),
    )
  }

  /** Follows reads backwards from everything that runs to the cycles that wait to be asked. */
  private spreadDemand(cycles: readonly CycleFacts[], due: Set<Id>) {
    if (!cycles.some((item) => item.cycle.update.kind === 'onDemand')) return
    const asked = new Set<Id>()
    const active = (pass: PassFacts) => {
      if (this.obstacle(pass, this.live())) return false
      const id = pass.cycle?.cycle.id
      return id === undefined || due.has(id) || asked.has(id)
    }
    for (let changed = true; changed;) {
      changed = false
      for (const pass of this.facts.passes) {
        if (!active(pass)) continue
        for (const read of [...pass.reads, ...pass.sources, pass.depthRead]) {
          const cycle = read?.resource.cycle
          if (cycle?.cycle.update.kind !== 'onDemand' || cycle === pass.cycle) continue
          if (asked.has(cycle.cycle.id)) continue
          asked.add(cycle.cycle.id)
          changed = true
        }
      }
    }
    const settled = new Map<Id, boolean>()
    const stale = (facts: CycleFacts): boolean => {
      const { id } = facts.cycle
      const known = settled.get(id)
      if (known !== undefined) return known
      settled.set(id, false)
      const { completed } = this.states.get(id)!
      const changes = (resource: ResourceFacts): boolean =>
        this.resources.get(resource.id)!.revision !== completed?.revisions[resource.id] ||
        resource.writers.some((i) => {
          const pass = this.facts.passes[i]
          if (!pass.cycle) return !this.obstacle(pass, this.live())
          const other = pass.cycle.cycle.id
          return due.has(other) || (asked.has(other) && stale(pass.cycle))
        })
      const result =
        !completed ||
        facts.inputs.some((input) => !equalValues(this.inputs[input], completed.inputs[input])) ||
        facts.levers.some((lever) => this.levers[lever.id] !== completed.levers[lever.id]) ||
        facts.outside.some((used) => changes(this.facts.resources.get(used)!))
      settled.set(id, result)
      return result
    }
    for (const cycle of cycles)
      if (asked.has(cycle.cycle.id) && !due.has(cycle.cycle.id) && stale(cycle)) due.add(cycle.cycle.id)
  }

  /** Revision that a resource will have when this frame has made everything it makes. */
  private revisionAfter(id: Id): number {
    const { facts, revision } = this.resources.get(id)!
    const changes = facts.writers.some((i) => {
      const pass = this.facts.passes[i]
      if (this.obstacle(pass, this.capturedBy(pass))) return false
      return !pass.cycle || this.running.get(pass.cycle.cycle.id)?.completes === true
    })
    return revision + (changes ? 1 : 0)
  }

  // -------------------------------------------------------------- one pass

  /** Why a pass cannot run, or null. */
  private obstacle(pass: PassFacts, { inputs }: Captured): 'disabled' | 'outOfRange' | null {
    const { when, id } = pass.planned.pass
    if (when && required(when.id, inputs, ['passes', id, 'when']) === 0) return 'disabled'
    const missing = (resource: ResourceFacts, mip: number | null | undefined, layer: number | null) => {
      const { size } = this.resources.get(resource.id)!
      if (size.kind !== 'texture') return false
      if ((mip ?? 0) >= size.mips) return true
      return layer !== null && layer >= mipExtent(resource.resource as Texture, size, mip ?? 0)[2]
    }
    if (
      this.targetsOf(pass).some((write) => missing(write.resource, write.mip, write.layer)) ||
      pass.reads.some((read) => read && missing(read.resource, read.read.mip, null)) ||
      (pass.depthRead && missing(pass.depthRead.resource, 0, pass.depthLayer))
    )
      return 'outOfRange'
    return null
  }
  private targetsOf(pass: PassFacts): readonly WriteFacts[] {
    return pass.depthWrite ? [...pass.writes, pass.depthWrite] : pass.writes
  }
  private hasRun(index: number): boolean {
    const pass = this.facts.passes[index]
    if (!pass.cycle) return this.ran.has(index)
    const running = this.running.get(pass.cycle.cycle.id)
    return !!running?.state.ran.includes(pass.planned.pass.id)
  }

  private runPass(pass: PassFacts): PassState {
    if (this.selection?.phase === 'shared' && !pass.cycle) return 'fresh'
    const running = pass.cycle && this.running.get(pass.cycle.cycle.id)
    if (pass.cycle && !running)
      return this.obstacle(pass, this.live()) === 'disabled' ? 'disabled' : 'fresh'
    const captured = running ? running.captured : this.live()
    const obstacle = this.obstacle(pass, captured)
    let part: { from: number; to: number; count: number } | null = null
    if (running) {
      const tiles = running.facts.parts
        .slice(running.from, running.to)
        .flat()
        .filter((tile) => tile.pass === pass.index)
      if (tiles.length)
        part = { from: tiles[0].index, to: tiles.at(-1)!.index + 1, count: tiles[0].count }
    }
    if (!obstacle && (!running || part)) {
      this.emit(pass, captured, part ?? { from: 0, to: 1, count: 1 })
      if (running)
        running.state = {
          ...running.state,
          ran: [...new Set([...running.state.ran, pass.planned.pass.id])],
        }
      else this.ran.add(pass.index)
    }
    if (running) this.settle(pass, running)
    if (obstacle) return obstacle
    if (!part) return running ? 'fresh' : 'ran'
    return part.from === 0 && part.to === part.count && running!.completes ? 'ran' : 'part'
  }

  /** Shows the results of a cycle: each one as soon as it is done when the whole cycle fits in
   * this frame, and all of them together when it was built out of sight. */
  private settle(pass: PassFacts, running: Running) {
    const { facts, completes } = running
    const last = pass.index === facts.members.at(-1)
    if (completes)
      for (const id of facts.makes) {
        const item = this.resources.get(id)!
        if (item.published || item.facts.cycle !== facts) continue
        const done = item.facts.writers.at(-1) === pass.index
        if (item.facts.storage.hidden ? !last : !done) continue
        for (const i of item.facts.writers)
          for (const write of this.targetsOf(this.facts.passes[i]))
            if (write.resource === item.facts) this.fill(item, write)
        this.publish(item)
        item.published = true
      }
    if (last && !completes) {
      const state = this.states.get(facts.cycle.id)!
      this.states.set(facts.cycle.id, { ...state, ran: running.state.ran })
    }
  }
  private publish(item: Working) {
    if (!item.work) return
    const { copy, scale } = item.work
    // Without a cycle, a content that only clears made is shown but never becomes history.
    const made = item.facts.cycle || item.facts.writers.some((i) => this.hasRun(i))
    const result = this.stored(copy, scale, made ? this.request.frame : -1)
    item.results = [result, ...item.results].slice(0, item.facts.storage.keep + 1)
    item.work = null
    item.source = null
    item.changed = true
  }

  private emit(pass: PassFacts, captured: Captured, part: { from: number; to: number; count: number }) {
    const { planned, index } = pass
    const path = ['passes', planned.pass.id]
    const area = this.areaOf(pass, captured)
    const region = area && partOf(area, part)
    // More parts than rows leave some parts empty.
    if (area && !region) return
    const seen = pass.reads.map((read) => read && this.read(pass, read, part.from > 0))
    const sources = pass.sources.map((read) => ({
      resource: read.resource.id,
      copy: this.read(pass, read, false).copy,
    }))
    const tested = pass.depthRead && this.read(pass, pass.depthRead, false)
    const last = part.to === part.count
    const writes = pass.writes.map((write) => this.write(pass, write, captured, part.from > 0, last))
    const depth: StepTarget | null = tested
      ? { resource: tested.resource, copy: tested.copy, load: 'load' }
      : pass.depthWrite && this.write(pass, pass.depthWrite, captured, part.from > 0, last)
    const reads = seen.map((read) => read && this.harmless(read, depth ? [...writes, depth] : writes))
    const uniforms: Record<string, number> = {}
    for (const { id, controls } of pass.uniforms)
      if (controls.kind === 'uniform') uniforms[controls.name] = captured.levers[id]
    // Hosts own the arrays among their inputs. Freezing the record keeps `freeze` out of them.
    const inputs = Object.freeze(
      Object.fromEntries(pass.inputs.map((id) => [id, required(id, captured.inputs, path)])),
    )
    const step: PassStep = {
      kind: 'pass',
      pass: planned.pass.id,
      index,
      reads,
      writes,
      ...(depth && { depth }),
      sources,
      inputs,
      uniforms,
      viewport: area && { width: area.width, height: area.height },
      region,
      captured: captured.frame,
    }
    this.steps.push(step)
  }

  /** Everything a pass renders, in texels of its targets. */
  private areaOf(pass: PassFacts, { levers }: Captured): Box | null {
    const { method, pass: declared } = pass.planned
    if (declared.type !== 'image' && method !== 'raster') return null
    const write = pass.writes[0] ?? pass.depthWrite
    const resource = write?.resource ?? pass.depthRead?.resource
    if (!resource || resource.resource.kind !== 'texture') return null
    const { size } = this.resources.get(resource.id)!
    if (size.kind !== 'texture') return null
    const scale = resource.scale ? levers[resource.scale.id] : 1
    const [width, height, depth] = mipExtent(resource.resource, size, write?.mip ?? 0)
    const layer = write?.layer ?? null
    return {
      x: 0,
      y: 0,
      z: layer ?? 0,
      width: Math.max(1, Math.ceil(width * scale - 1e-6)),
      height: Math.max(1, Math.ceil(height * scale - 1e-6)),
      depth: layer !== null || method === 'raster' ? 1 : depth,
    }
  }

  // -------------------------------------------------------------- copies

  private free(item: Working, ...taken: (number | null | undefined)[]): number {
    const { copies, keep: kept, hidden, internal } = item.facts.storage
    // Work out of sight leaves every result readable. Anything else is finished in this
    // frame, which makes the oldest result one too many.
    const readable = internal ? 0 : hidden ? kept + 1 : kept
    const used = new Set([
      ...item.results.slice(0, readable).map((result) => result.copy),
      item.work?.copy,
      item.source,
      ...taken,
    ])
    for (let copy = 0; copy < copies; copy++) if (!used.has(copy)) return copy
    return fail(
      'copies',
      ['resources', item.facts.id],
      `Every copy of ${item.facts.id} is still in use. This is a mistake of the planner`,
      { resource: item.facts.id, copies, used: [...used].map((copy) => copy ?? null) },
      'runtime',
    )
  }

  /** The copy that a pass sees when it reads the newest content, or null when there is none. */
  private visible(pass: PassFacts, item: Working): number | null {
    const outside = item.facts.storage.hidden !== null && pass.cycle !== item.facts.cycle
    if (!outside && item.work) return item.work.copy
    return item.results[0]?.copy ?? null
  }

  private read(pass: PassFacts, facts: ReadFacts, continues: boolean): StepRead {
    const { read, resource } = facts
    const item = this.resources.get(resource.id)!
    if (read.previous !== undefined) return this.earlier(pass, item, read.previous)
    const base = { resource: resource.id, mix: 1, valid: true }
    // A pass in parts goes on reading the copy that it began to replace.
    if (
      continues &&
      item.source !== null &&
      this.targetsOf(pass).some((w) => w.swap && w.resource === resource)
    ) {
      const scale = item.results.find((result) => result.copy === item.source)?.scale ?? 1
      return { ...base, copy: item.source, next: item.source, scale }
    }
    this.supply(pass, item, facts)
    const copy = this.visible(pass, item)!
    const scale = (item.work?.copy === copy ? item.work.scale : item.results[0]?.scale) ?? 1
    const [newest, older] = item.results
    if (read.blend && older && newest.copy === copy && pass.cycle !== resource.cycle) {
      const cycle = resource.cycle && this.states.get(resource.cycle.cycle.id)
      const continuous = older.frame >= this.cut && resource.cycle?.cycle.interpolate
      if (cycle && continuous && cycle.blend > 0) {
        const time =
          pass.cycle && this.order?.has(pass.cycle) ? this.capturedBy(pass).time : this.request.time
        const mix = Math.min(1, Math.max(0, (time - newest.time) / cycle.blend))
        return { ...base, copy: older.copy, next: newest.copy, mix, scale: newest.scale }
      }
    }
    return { ...base, copy, next: copy, scale }
  }

  private earlier(pass: PassFacts, item: Working, previous: number): StepRead {
    const { frame } = this.request
    const { cycle } = item.facts
    let found: StoredResult | undefined
    if (cycle) {
      const inside = pass.cycle === cycle
      const pending = !item.published && this.running.get(cycle.cycle.id)?.completes === true
      found =
        item.results[
          inside ? (item.published ? previous : previous - 1) : pending ? previous - 1 : previous
        ]
    } else found = item.results.find((result) => result.frame === frame - previous)
    const valid = found !== undefined && found.frame >= this.cut
    const copy = found?.copy ?? 0
    return { resource: item.facts.id, copy, next: copy, mix: 1, valid, scale: found?.scale ?? 1 }
  }
  /** An invalid result is bound but never shown, so any copy will do that the pass, or an
   * earlier one that it depends on, does not write. */
  private harmless(read: StepRead, targets: readonly StepTarget[]): StepRead {
    if (read.valid) return read
    const { facts, work } = this.resources.get(read.resource)!
    const written = targets.filter((item) => item.resource === read.resource).map((item) => item.copy)
    const fits = (copy: number) => !written.includes(copy) && copy !== work?.copy
    if (fits(read.copy)) return read
    for (let copy = 0; copy < facts.storage.copies; copy++)
      if (fits(copy)) return { ...read, copy, next: copy }
    return read
  }

  /** Clears what a skipped pass would have written before anyone reads it. */
  private supply(pass: PassFacts, item: Working, { writes }: ReadFacts) {
    const { cycle, carried } = item.facts
    if (carried) return
    // The last result of a cycle is what its readers want. Without a cycle every result belongs to
    // one frame, so what is there now is older, and a skipped pass leaves its clear value.
    if (cycle && !item.work && item.results.length) return
    if (cycle && pass.cycle !== cycle) {
      if (item.work && !item.facts.storage.hidden) return
      if (item.results.length) return
      // The cycle finished without making this one, so an empty result stands in for it.
      const copy = this.free(item)
      const { resource } = item.facts
      const depth = resource.kind === 'texture' && resource.format.startsWith('depth')
      const value = writes.at(-1)?.clear ?? (depth ? [0] : [0, 0, 0, 0])
      this.steps.push({ kind: 'clear', resource: item.facts.id, copy, mip: null, layer: null, value })
      item.results = [this.stored(copy, 1)]
      item.changed = true
      return
    }
    item.work ??= { copy: this.free(item), scale: 1 }
    for (const write of writes) this.fill(item, write)
  }
  private fill(item: Working, write: WriteFacts) {
    if (this.hasRun(write.pass) || item.facts.carried || !item.work) return
    const place = placeOf(write)
    if (this.filled.has(place)) return
    // Another pass may have written the same place, or a part of it, before or after this one.
    const written = item.facts.writers
      .flatMap((i) => this.targetsOf(this.facts.passes[i]))
      .filter(
        (other) => other.resource === item.facts && overlaps(other, write) && this.hasRun(other.pass),
      )
    for (const part of this.leftBy(written, write, item)) {
      this.filled.add(place)
      this.steps.push({
        kind: 'clear',
        resource: item.facts.id,
        copy: item.work.copy,
        ...part,
        value: write.clear,
      })
    }
  }
  /** What of a write the others have not touched, in as few parts as possible. */
  private leftBy(others: readonly Part[], { mip, layer }: Part, { facts, size }: Working): Part[] {
    if (size.kind !== 'texture') return others.length ? [] : [{ mip: null, layer: null }]
    const layersOf = (at: number) => mipExtent(facts.resource as Texture, size, at)[2]
    if (mip !== null && (mip >= size.mips || (layer !== null && layer >= layersOf(mip)))) return []
    if (!others.length) return [{ mip, layer }]
    const all = (count: number) => Array.from({ length: count }, (_, i) => i)
    return (mip === null ? all(size.mips) : [mip]).flatMap((at) => {
      const here = others.filter((other) => overlaps(other, { mip: at, layer }))
      if (!here.length) return [{ mip: at, layer }]
      if (layer !== null || here.some((other) => other.layer === null)) return []
      return all(layersOf(at))
        .filter((slice) => !here.some((other) => other.layer === slice))
        .map((slice) => ({ mip: at, layer: slice }))
    })
  }
  private write(
    pass: PassFacts,
    write: WriteFacts,
    { levers }: Captured,
    continues: boolean,
    last: boolean,
  ): StepTarget {
    const { facts } = this.resources.get(write.resource.id)!
    const item = this.resources.get(facts.id)!
    const scale = facts.scale ? levers[facts.scale.id] : 1
    if (write.swap && !continues) {
      const source = item.work?.copy ?? item.results[0]?.copy ?? null
      item.source = source
      const copy = this.free(item, source)
      item.work = { copy, scale }
    } else if (!item.work) {
      if (facts.storage.inPlace) item.changed = true
      else {
        const from = item.results[0]?.copy
        const copy = this.free(item)
        const { resource } = facts
        const covers =
          !write.modify &&
          write.layer === null &&
          (write.mip === null || (resource.kind === 'texture' && (resource.mips ?? 1) === 1))
        item.work = { copy, scale }
        if (facts.carried && !covers && from !== undefined)
          this.steps.push({ kind: 'duplicate', resource: facts.id, from, to: copy })
      }
    }
    if (write.swap && last) item.source = null
    const copy = item.work?.copy ?? item.results[0].copy
    let load = loadRule({
      ...write,
      earlier: write.earlier.some((i) => this.hasRun(i)) || this.isFilled(write),
      sibling: write.siblings.some((i) => this.hasRun(i)),
      chain: write.depthPrior?.some((i) => this.hasRun(i)),
    })
    if (continues) load = 'load'
    if (load !== 'clear') return { resource: facts.id, copy, load }
    const { method } = pass.planned
    if (method === 'raster' || method === 'fragment')
      return { resource: facts.id, copy, load, clear: write.clear }
    // Only a render pass can clear as it begins. Other passes find the target cleared already.
    this.steps.push({
      kind: 'clear',
      resource: facts.id,
      copy,
      mip: write.mip,
      layer: write.layer,
      value: write.clear,
    })
    return { resource: facts.id, copy, load: 'load' }
  }
  private isFilled(write: WriteFacts): boolean {
    return write.earlier.some((i) =>
      this.targetsOf(this.facts.passes[i]).some(
        (other) => other.resource === write.resource && this.filled.has(placeOf(other)),
      ),
    )
  }
}

const placeOf = (write: WriteFacts) => `${write.resource.id}/${write.mip}/${write.layer}`
const tickOf = (time: number, hertz: number) => Math.floor(time * hertz + 1e-9)

/** The part of a target that tiles [from, to) of `count` cover, or null when it is empty. Volumes
 * and arrays are cut between slices when there are enough, and other targets between rows. */
export function partOf(
  area: Box,
  { from, to, count }: Readonly<{ from: number; to: number; count: number }>,
): Box | null {
  const at = (length: number, tile: number) => Math.floor((length * tile) / count)
  if (area.depth >= count && area.depth > 1) {
    const z = at(area.depth, from)
    const depth = at(area.depth, to) - z
    return depth ? { ...area, z: area.z + z, depth } : null
  }
  const y = at(area.height, from)
  const height = at(area.height, to) - y
  return height ? { ...area, y, height } : null
}
