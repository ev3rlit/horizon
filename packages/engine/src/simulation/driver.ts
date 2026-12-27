import { z } from 'zod'
import { id } from '../identifier.js'
import { checkTree, freeze, sameData } from '../declarations.js'
import { Arena, type ArenaEvent, type JointAction, type ArenaSnapshot, type Seat } from './arena.js'
import { initialize, type Config, type Initialization } from './init.js'
import { openClock, type ClockSave } from './clock.js'
import { deadline } from '../worlds/clock.js'
import {
  arenaSpace,
  decodeAction,
  intent,
  views,
  validateJoint,
  score,
  seats,
  type Outcome,
  type View,
  type Joint,
  type Controller,
} from './space.js'
export { ARENA_SPACE, rule, type View, type Joint } from './space.js'
export type { Seat } from './arena.js'
export type { Config } from './init.js'

export type Token = { world: string; generation: number; episode: number; decision: number }
export type Frame = {
  token: Token
  tick: number
  atUs: number
  ticks: number
  reason: Outcome
  limitReached: boolean
  views: Record<Seat, View>
  rewards: Record<Seat, number>
  state: ReturnType<Arena['view']>
  events: (ArenaEvent & { id: string })[]
  input?: { actions: JointAction; atUs: number }
}
export type Save = {
  version: 1
  space: 'arena-v1'
  init: Initialization
  arena: ArenaSnapshot
  clock: ClockSave
  frame: Frame
}
type Session = { arena: Arena; init: Initialization; clock: ReturnType<typeof openClock>; frame: Frame }
type Pending = { actions: JointAction; atUs: number; events: ArenaEvent[] }
/** A rejected command has no effect. Quarantine after a failed turn requires explicit recovery. */
export class SimulationError extends Error {
  constructor(
    readonly code: string,
    readonly committed: number,
    readonly quarantined = false,
    options?: ErrorOptions,
  ) {
    super(code, options)
  }
}
export function ended(f: Frame) {
  return f.reason !== 'decision' && f.reason !== 'initial'
}
function frameOf(
  arena: Arena,
  token: Token,
  limit: number,
  events: ArenaEvent[],
  input?: Frame['input'],
): Frame {
  const tick = arena.ticks
  const ticks = token.decision ? tick - (token.decision - 1) * 12 : 0
  const reason =
    events.find((e) => e.kind === 'end')?.winner ??
    (tick >= limit ? 'limit' : tick ? 'decision' : 'initial')
  const reward = (seat: Seat) => score(events, ticks, reason, seat).reward
  return freeze({
    token,
    tick,
    atUs: deadline(tick, 120),
    ticks,
    reason,
    limitReached: tick >= limit,
    views: views(arena, events),
    rewards: { blue: reward('blue'), red: reward('red') },
    state: arena.view(),
    events: events.map((e, i) => ({ ...e, id: [token.episode, token.decision, e.tick, i].join('/') })),
    ...(input && { input }),
  })
}
function close(session?: Session) {
  session?.clock.dispose()
  session?.arena.dispose()
}
const tokenSchema = z.strictObject({
  world: id,
  generation: z.int().positive(),
  episode: z.uint32(),
  decision: z.uint32(),
})

const eventSchema = z.strictObject({
  id: z.string(),
  tick: z.int().positive(),
  kind: z.enum(['cast', 'rejected', 'contact', 'hit', 'end']),
  source: z.enum(seats),
  target: z.enum(seats),
  amount: z.number().nonnegative(),
  skill: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  reason: z.string().optional(),
  winner: z.enum(['blue', 'red', 'draw']).optional(),
})
const savedOwner = z.object({
  execution: z.object({ scope: z.object({ id: z.string(), generation: z.int() }) }),
})

// frameOf rebuilds observations and scores, but its inputs and event history
// come from the save. Check those against the closed interval before restoring.
// The final mask cannot validate an earlier press: that press may have set a lock.
function validHistory({ frame, arena, clock, init }: Save) {
  const { token, events, tick, ticks, input, state } = frame
  if (clock.kind === 'execution') {
    const { scope } = savedOwner.parse(clock.cursor).execution
    if (scope.id !== token.world || scope.generation !== token.generation) return false
  }
  if (!token.decision) return !input && !events.length
  const start = (token.decision - 1) * 12
  if (
    !input ||
    Object.keys(input).length !== 2 ||
    input.atUs !== deadline(start + 1, 120) ||
    Object.keys(input.actions).length !== 2
  )
    return false
  const pending = new Set<Seat>()
  for (const seat of seats) {
    const action = input.actions[seat]
    intent(action)
    if (Math.hypot(...action.move) > 1 + 4 * Number.EPSILON) return false
    if (arena.pressed[seat] !== (ticks === 1 ? action.skill : 0)) return false
    if (action.skill && ticks >= 2) pending.add(seat)
  }

  let last = start
  const strikes = new Set<Seat>()
  const contacts: Record<Seat, number[]> = { blue: [], red: [] }
  const winner = !state.blue.hp ? (!state.red.hp ? 'draw' : 'red') : !state.red.hp ? 'blue' : undefined
  if (!!winner !== (events.at(-1)?.kind === 'end')) return false
  for (const event of events) {
    const e = eventSchema.parse(event)
    if (e.tick <= start || e.tick > tick || e.tick < last || (e.kind !== 'contact' && e.tick % 2))
      return false
    last = e.tick
    if ((e.kind === 'end') !== !!e.winner) return false
    if (e.kind === 'rejected') {
      if (e.reason !== (e.skill === 1 ? 'strike.unavailable' : 'dash.unavailable')) return false
    } else if (e.kind !== 'contact' && e.reason !== undefined) return false
    const self = e.source === e.target
    switch (e.kind) {
      case 'cast':
      case 'rejected':
        if (
          e.tick !== start + 2 ||
          !pending.delete(e.source) ||
          e.skill !== input.actions[e.source].skill ||
          self !== (e.skill === 2)
        )
          return false
        if (e.amount !== (e.kind === 'cast' && e.skill === 2 ? init.settings.dashCost : 0)) return false
        if (e.kind === 'cast' && e.skill === 1) strikes.add(e.source)
        break
      case 'hit':
        if (self || e.amount <= 0 || e.skill === 2) return false
        if (e.skill === 1 && (e.tick !== start + 2 || !strikes.delete(e.source))) return false
        if (e.skill === 0 && contacts[e.source].shift() !== e.tick) return false
        break
      case 'contact':
        if (e.amount || !e.reason || e.skill === 1) return false
        if (!self) {
          if (e.skill !== 0 || e.reason !== 'projectile') return false
          contacts[e.source].push(e.tick + (e.tick % 2))
        }
        break
      case 'end':
        if (
          event !== events.at(-1) ||
          e.tick !== tick ||
          e.winner !== winner ||
          self ||
          e.skill ||
          e.amount ||
          e.source !== (winner === 'red' ? 'red' : 'blue')
        )
          return false
    }
  }
  return !pending.size
}

/** Own one manual match and publish only completed immutable decisions. */
export class Simulation {
  private session?: Session
  private pending?: Pending
  private failed = false
  private closed = false
  private notifying = false
  private listeners = new Set<(f: Frame) => void>()
  private diagnostics: string[] = []
  // Forks share only a generation allocator. A sibling action cannot be
  // mistaken for live input even when both simulations have the same world ID.
  private lineage = { high: 0 }
  private predictive = false
  constructor(
    readonly world: string,
    generation = 0,
  ) {
    id.parse(world)
    this.lineage.high = z.int().nonnegative().parse(generation)
  }
  private refuse(code: string, cause?: unknown): never {
    throw new SimulationError(code, this.session?.frame.tick ?? 0, this.failed, { cause })
  }
  private available() {
    if (this.closed || this.notifying) this.refuse('simulation.closed')
  }
  private active() {
    this.available()
    if (!this.session || this.failed) this.refuse('simulation.inactive')
    return this.session
  }
  private replace(config: Config, saved?: Save) {
    this.available()
    let arena: Arena | undefined, clock: Session['clock'] | undefined
    try {
      checkTree(config)
      const init = initialize(config, (this.session?.init.config.episode ?? 0) + 1)
      const last = saved?.frame
      const generation = z
        .int()
        .positive()
        .parse(Math.max(this.lineage.high, last?.token.generation ?? 0) + 1)
      const token = {
        world: this.world,
        generation,
        episode: init.config.episode,
        decision: last?.token.decision ?? 0,
      }
      if (saved) {
        checkTree(saved)
        tokenSchema.parse(saved.frame.token)
        if (
          saved.version !== 1 ||
          saved.space !== 'arena-v1' ||
          !sameData(saved.init, init) ||
          !saved.arena?.gas ||
          !saved.clock ||
          saved.clock.tick !== saved.arena.ticks ||
          saved.frame.tick !== saved.arena.ticks ||
          saved.frame.tick > init.config.limit ||
          saved.frame.token.world !== this.world ||
          saved.frame.token.decision !== Math.ceil(saved.frame.tick / 12) ||
          !Array.isArray(saved.frame.events) ||
          !validHistory(saved)
        )
          throw Error('simulation.snapshot')
      }
      arena = new Arena(init.settings, saved?.arena)
      clock = openClock(
        { id: this.world, generation },
        init.config.timing ?? saved?.clock.kind,
        saved?.clock,
      )
      const frame = frameOf(arena, token, init.config.limit, last?.events ?? [], last?.input)
      if (
        last &&
        (!sameData({ ...last, token: { ...last.token, generation } }, frame) ||
          (!ended(frame) && frame.tick % 12 !== 0))
      )
        throw Error('simulation.snapshot')
      const old = this.session
      this.session = { arena, clock, init, frame }
      this.lineage.high = generation
      this.pending = undefined
      this.failed = false
      this.diagnostics = []
      close(old)
      return frame
    } catch (e) {
      arena?.dispose()
      clock?.dispose()
      this.refuse(saved ? 'simulation.snapshot' : 'simulation.config', e)
    }
  }
  /** Start a new generation only after all settings and the initial observation are valid. */
  reset(config: Config): Frame {
    return this.replace(config)
  }
  /** Read the last published decision without consuming events. */
  observe() {
    return this.active().frame
  }
  /** Inspect the immutable episode parameters and the most recent observer warnings. */
  inspect() {
    const { clock, init, arena } = this.active()
    return {
      init,
      timing: clock.kind,
      tick: arena.ticks,
      state: arena.view(),
      pending: !!this.pending,
      warnings: [...this.diagnostics],
    }
  }
  /** Register a read-only observer for completed transitions. */
  subscribe(listener: (frame: Frame) => void) {
    this.available()
    if (this.predictive) this.refuse('simulation.predictive')
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  /** Reserve both seats at the next physics deadline without spending a turn. */
  act(token: Token, actions: Joint | JointAction, atUs?: number) {
    const { frame } = this.active()
    if (this.pending) this.refuse('simulation.pending')
    if (!tokenSchema.safeParse(token).success || !sameData(frame.token, token))
      this.refuse('simulation.stale')
    if (ended(frame)) this.refuse('simulation.terminal')
    const at = deadline(frame.tick + 1, 120)
    if (atUs !== undefined && atUs !== at)
      this.refuse(atUs <= frame.atUs ? 'execution.lateInput' : 'simulation.time')
    try {
      const joint = validateJoint(actions, frame.views)
      this.pending = {
        actions: joint,
        atUs: at,
        events: [],
      }
    } catch (error) {
      this.refuse(
        error instanceof Error && error.message === 'simulation.mask'
          ? 'simulation.mask'
          : 'simulation.action',
        error,
      )
    }
  }
  /** Resume the same reservation for up to budget physics turns. A partial turn emits no transition. */
  advance(budget = 12): Frame | undefined {
    const s = this.active(),
      p = this.pending
    if (!p) this.refuse('simulation.noAction')
    if (!Number.isSafeInteger(budget) || budget < 0) this.refuse('simulation.budget')
    const { frame, arena, clock, init } = s
    let committed = arena.ticks
    try {
      while (budget-- > 0) {
        const turn = clock.next()
        const events = arena.tick(p.actions, turn.through === p.atUs, turn.combat)
        p.events.push(...events)
        committed = arena.ticks
        if (!turn.decision && committed < init.config.limit && !events.some((e) => e.kind === 'end'))
          continue
        const next = frameOf(
          arena,
          { ...frame.token, decision: frame.token.decision + 1 },
          init.config.limit,
          p.events,
          { actions: p.actions, atUs: p.atUs },
        )
        for (const seat of seats) {
          const actual = frame.state[seat].hp - next.state[seat].hp
          const hits = next.events
            .filter((e) => e.kind === 'hit' && e.target === seat)
            .reduce((a, e) => a + e.amount, 0)
          if (Math.abs(actual - hits) > 1e-7) throw Error('simulation.health')
        }
        s.frame = next
        this.pending = undefined
        this.diagnostics = []
        this.notifying = true
        try {
          for (const listener of [...this.listeners])
            try {
              listener(next)
            } catch {
              this.diagnostics.push('simulation.observer')
            }
        } finally {
          this.notifying = false
        }
        return next
      }
    } catch (cause) {
      this.failed = true
      throw new SimulationError('simulation.turn', committed, true, { cause })
    }
  }
  /** Submit one joint action and drive to the first boundary. */
  step(token: Token, actions: Joint | JointAction): Frame {
    this.act(token, actions)
    return this.advance()!
  }
  /** Validate both controller contracts before asking either controller for input. */
  play(players: Record<Seat, Controller>): Frame {
    const f = this.observe()
    if (ended(f) || this.pending) this.refuse('simulation.inactive')
    for (const s of seats)
      if (!players[s]?.version || !sameData(players[s].space, arenaSpace))
        this.refuse('simulation.space')
    const choose = (s: Seat) => players[s].choose(f.views[s])
    const read = (s: Seat) => {
      const value = choose(s)
      return typeof value === 'number' ? decodeAction(value) : value
    }
    return this.step(f.token, { blue: read('blue'), red: read('red') })
  }
  /** Save the arena, execution phase and observation cursor at a decision boundary. */
  snapshot(): Save {
    const { init, arena, clock, frame } = this.active()
    if (this.pending) this.refuse('simulation.pending')
    return freeze({
      version: 1 as const,
      space: 'arena-v1' as const,
      init,
      arena: arena.snapshot(),
      clock: clock.snapshot(),
      frame,
    })
  }
  /** Prepare and validate a detached candidate before replacing this generation. */
  restore(save: Save): Frame {
    if (!save?.init?.config || !save?.frame?.token) this.refuse('simulation.snapshot')
    return this.replace(save.init.config, structuredClone(save))
  }
  /** Open an isolated prediction with a fresh generation and no live subscriptions. */
  fork() {
    const branch = new Simulation(this.world)
    branch.lineage = this.lineage
    branch.predictive = true
    branch.restore(this.snapshot())
    return branch
  }
  /** Release all retained state, observers and pending work. */
  dispose() {
    if (this.notifying) this.refuse('simulation.closed')
    close(this.session)
    this.session = undefined
    this.listeners.clear()
    this.pending = undefined
    this.closed = true
  }
}
