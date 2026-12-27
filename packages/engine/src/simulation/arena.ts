import { z } from 'zod'
import type { Snapshot } from '../composition/index.js'
import { sameData } from '../declarations.js'
import { sweepSphere } from '../domains/physics.js'
import { compileController, controller, enclosure, point, post, space, stop } from '../physics/index.js'
import { quantity } from '../units/index.js'
import { Combat } from './arena-gas.js'

const seats = ['blue', 'red'] as const
export type Seat = (typeof seats)[number]
export type Intent = { move: readonly [number, number]; skill: 0 | 1 | 2 }
export type JointAction = Record<Seat, Intent>
export type ArenaEvent = {
  tick: number
  kind: 'hit' | 'cast' | 'rejected' | 'end' | 'contact'
  source: Seat
  target: Seat
  amount: number
  skill: Intent['skill']
  reason?: string
  winner?: Seat | 'draw'
}

const opponent = { blue: 'red', red: 'blue' } as const
const bounds = z.number().min(-10).max(10)
const position = z.strictObject({ x: bounds, y: bounds })
const velocity = z.number().min(-240).max(240)
const health = z.number().positive().max(100)
const projectile = position.extend({
  source: z.enum(seats),
  vx: velocity,
  vy: velocity,
  damage: health,
})
export const arenaConfigSchema = z.strictObject({
  seed: z.uint32().optional(),
  hp: z.strictObject({ blue: health.optional(), red: health.optional() }).optional(),
  positions: z.strictObject({ blue: position.optional(), red: position.optional() }).optional(),
  damage: health.optional(),
  speed: z.number().positive().max(120).optional(),
  cooldownTicks: z.int().min(0).max(7200).optional(),
  dashCost: z.number().min(0).max(100).optional(),
  friction: z.number().positive().max(2).optional(),
  obstacles: z
    .array(position.extend({ radius: z.number().positive().max(10) }))
    .max(128)
    .optional(),
  projectiles: z.array(projectile).max(128).optional(),
})
export type ArenaConfig = z.infer<typeof arenaConfigSchema>
const body = position.extend({ vx: velocity, vy: velocity })
type Body = z.infer<typeof body>
const skill = z.union([z.literal(0), z.literal(1), z.literal(2)])
const state = z.strictObject({
  version: z.literal(1),
  config: arenaConfigSchema,
  ticks: z.int().nonnegative().max(1e9),
  bodies: z.strictObject({ blue: body, red: body }),
  pressed: z.strictObject({ blue: skill, red: skill }),
  // Positions at any tick follow exactly from the launch and the clock. Keep
  // stable launch indices to distinguish two shots with identical values.
  airborne: z.array(z.int().nonnegative()).max(128),
  contacts: z.array(z.int().nonnegative()).max(128),
  gas: z.custom<Snapshot>((v) => !!v && typeof v === 'object'),
})
export type ArenaSnapshot = z.infer<typeof state>

const plane = space('Arena', 'm')
const p = (x: number, y: number) => point(plane, x, y)
const radius = 0.2
function layout({ obstacles = [] }: ArenaConfig) {
  return compileController(
    controller(
      'Runner',
      plane,
      quantity('m', radius),
      stop(),
      enclosure('Bounds', p(-10 - radius, -10 - radius), p(10 + radius, 10 + radius)),
      obstacles.map(({ x, y, radius }, i) => post('Post' + i, p(x, y), quantity('m', radius))),
    ),
  )
}

function spawn(config: ArenaConfig, seat: Seat): Body {
  const { x, y } = config.positions?.[seat] ?? { x: seat === 'blue' ? -0.5 : 0.5, y: 0 }
  return { x, y, vx: 0, vy: 0 }
}

function validate(saved: ArenaSnapshot, config: ArenaConfig) {
  if (!sameData(saved.config, config)) throw new Error('arena.snapshot.config')
  const { airborne, contacts, ticks, pressed, gas } = saved
  if (
    gas.tick !== Math.round(((ticks - (ticks % 2)) * 1e6) / 120) ||
    gas.seed !== (config.seed ?? 71) ||
    gas.processors?.length !== 1 ||
    gas.inputs.length
  )
    throw new Error('arena.snapshot.gas')
  const shots = [...airborne, ...contacts]
  if (
    shots.some((i) => !config.projectiles?.[i]) ||
    new Set(shots).size !== shots.length ||
    airborne.some((id, i) => i > 0 && id < airborne[i - 1]) ||
    (ticks % 2 === 0 && (contacts.length || pressed.blue || pressed.red))
  )
    throw new Error('arena.snapshot.physics')
}

// A single impact uses the relative motion of the shot and its moving victim.
// A post wins an equal-time tie. Visibility follows the same blocking geometry.
function blocker(config: ArenaConfig, x: number, y: number, nextX: number, nextY: number) {
  let first = Infinity
  for (const o of config.obstacles ?? []) {
    const hit = sweepSphere([x, y, 0], [nextX, nextY, 0], 0, [o.x, o.y, 0], o.radius)
    if (hit) first = Math.min(first, hit.fraction)
  }
  return first
}

/** Run the two-seat arena at 120 Hz. Combat consumes one-shot input and queued contacts every second tick. */
export class Arena {
  private readonly config: ArenaConfig
  private readonly map: ReturnType<typeof layout>
  private readonly gas: Combat
  private readonly bodies: Record<Seat, Body>
  private readonly pressed: Record<Seat, Intent['skill']>
  private readonly contacts: number[]
  private airborne: number[]
  private time: number
  private ended: boolean

  constructor(config: ArenaConfig = {}, saved?: ArenaSnapshot) {
    this.config = arenaConfigSchema.parse(config)
    const copy = saved === undefined ? undefined : state.parse(saved)
    if (copy) validate(copy, this.config)
    this.time = copy?.ticks ?? 0
    this.map = layout(this.config)
    this.bodies = copy?.bodies ?? { blue: spawn(this.config, 'blue'), red: spawn(this.config, 'red') }
    for (const { x, y } of Object.values(this.bodies)) {
      const open = this.map.open(p(x, y))
      if (!open.ok || !open.value) throw new Error('arena.physics.overlap')
    }
    this.airborne = copy?.airborne ?? this.config.projectiles?.map((_, i) => i) ?? []
    this.contacts = copy?.contacts ?? []
    this.pressed = copy?.pressed ?? { blue: 0, red: 0 }
    this.gas = new Combat(this.config, copy?.gas)
    this.ended = !this.gas.hp('blue') || !this.gas.hp('red')
  }

  /** Return the number of processed physics ticks since initialization. */
  get ticks() {
    return this.time
  }

  /** Copy authoritative body and GAS attributes. Visibility is applied by the caller before encoding a policy view. */
  view() {
    return {
      blue: { ...this.bodies.blue, ...this.gas.stats('blue') },
      red: { ...this.bodies.red, ...this.gas.stats('red') },
    }
  }

  /** Test sight in metres before revealing an opponent's state or attack eligibility. */
  visible(seat: Seat) {
    const a = this.bodies[seat],
      b = this.bodies[opponent[seat]]
    return (
      Math.hypot(a.x - b.x, a.y - b.y) <= 10 && blocker(this.config, a.x, a.y, b.x, b.y) === Infinity
    )
  }

  private canStrike(seat: Seat) {
    const other = opponent[seat]
    const a = this.bodies[seat],
      b = this.bodies[other]
    return (
      Math.hypot(a.x - b.x, a.y - b.y) <= 1.5 && this.visible(seat) && this.gas.canUse(seat, other, 1)
    )
  }

  /** Read availability in the order wait, attack, dash. A true value permits the action. */
  allowed(seat: Seat): [boolean, boolean, boolean] {
    return [true, !this.ended && this.canStrike(seat), !this.ended && this.gas.canUse(seat, seat, 2)]
  }

  private move(seat: Seat, move: Intent['move'], distance: number, events: ArenaEvent[], dash = false) {
    const b = this.bodies[seat]
    const scale = distance / Math.max(1, Math.hypot(...move))
    const x = b.x + scale * move[0],
      y = b.y + scale * move[1]
    if (!dash) {
      b.vx = 0
      b.vy = 0
    }
    if (x === b.x && y === b.y) return
    const result = this.map.move(p(b.x, b.y), p(x, y))
    if (!result.ok) throw new Error(result.error.code)
    const { position, legs } = result.value
    if (!dash) {
      b.vx = (position.x - b.x) * 120
      b.vy = (position.z - b.y) * 120
    }
    b.x = position.x
    b.y = position.z
    for (const hit of legs[0]?.hit?.contacts ?? [])
      events.push({
        kind: 'contact',
        tick: this.time,
        source: seat,
        target: seat,
        amount: 0,
        skill: dash ? 2 : 0,
        reason: hit.id,
      })
  }

  private fly(previous: Record<Seat, Body>, events: ArenaEvent[]) {
    this.airborne = this.airborne.filter((i) => {
      const shot = this.config.projectiles![i]
      const { source, vx, vy } = shot,
        target = opponent[source]
      const x = shot.x + (vx * (this.time - 1)) / 120,
        y = shot.y + (vy * (this.time - 1)) / 120
      const nx = shot.x + (vx * this.time) / 120,
        ny = shot.y + (vy * this.time) / 120
      const a = previous[target],
        b = this.bodies[target]
      const hit = sweepSphere([x - a.x, y - a.y, 0], [nx - b.x, ny - b.y, 0], 0, [0, 0, 0], radius)
      const wall = blocker(this.config, x, y, nx, ny)
      if (hit && hit.fraction < wall) {
        this.contacts.push(i)
        events.push({
          kind: 'contact',
          tick: this.time,
          source,
          target,
          amount: 0,
          skill: 0,
          reason: 'projectile',
        })
        return false
      }
      return wall === Infinity && Math.max(Math.abs(nx), Math.abs(ny)) <= 10
    })
  }

  private resolve(actions: JointAction, events: ArenaEvent[]) {
    const tick = this.time
    this.gas.sample(tick)
    // Both target checks see the same poses and HP, before either strike or dash.
    const attacks = seats.filter((s) => this.pressed[s] === 1 && this.canStrike(s))
    const hits = this.contacts.splice(0).map((i) => {
      const { source, damage } = this.config.projectiles![i]
      return { source, damage, skill: 0 as Intent['skill'] }
    })
    for (const source of seats) {
      const skill = this.pressed[source]
      this.pressed[source] = 0
      if (!skill) continue
      const target = skill === 1 ? opponent[source] : source
      const legal = skill === 1 ? attacks.includes(source) : this.gas.canUse(source, source, 2)
      if (!legal) {
        events.push({
          kind: 'rejected',
          tick,
          source,
          target,
          skill,
          amount: 0,
          reason: skill === 1 ? 'strike.unavailable' : 'dash.unavailable',
        })
        continue
      }
      this.gas.tap(source, skill)
      events.push({
        kind: 'cast',
        tick,
        source,
        target,
        skill,
        amount: skill === 2 ? (this.config.dashCost ?? 20) : 0,
      })
      if (skill === 1) hits.push({ source, skill, damage: this.config.damage ?? 12 })
      else this.move(source, actions[source].move, 1, events, true)
    }
    for (const { source, damage, skill } of hits) {
      const target = opponent[source]
      const amount = this.gas.hit(source, target, damage)
      if (amount > 0) events.push({ kind: 'hit', tick, source, target, skill, amount })
    }
    if (hits.length) {
      const blue = this.gas.hp('blue'),
        red = this.gas.hp('red')
      this.ended = !blue || !red
      if (this.ended) {
        const winner = blue === red ? 'draw' : blue ? 'blue' : 'red'
        const source = winner === 'draw' ? 'blue' : winner
        events.push({ kind: 'end', tick, source, target: opponent[source], amount: 0, skill: 0, winner })
      }
    }
  }

  /** Apply a previously accepted joint action. Hold movement each tick and set press only on the first tick. */
  tick(actions: JointAction, press: boolean, adjudicate = (this.time + 1) % 2 === 0): ArenaEvent[] {
    if (this.ended) throw new Error('arena.ended')
    const events: ArenaEvent[] = []
    const previous = this.airborne.length
      ? { blue: { ...this.bodies.blue }, red: { ...this.bodies.red } }
      : undefined
    this.time++
    for (const s of seats) {
      if (press) this.pressed[s] = actions[s].skill
      this.move(
        s,
        actions[s].move,
        ((this.config.speed ?? 3) * (this.config.friction ?? 1)) / 120,
        events,
      )
    }
    if (previous) this.fly(previous, events)
    if (adjudicate) this.resolve(actions, events)
    return events
  }

  /** Capture a transportable checkpoint including pending presses, contacts and the linked GAS processor. */
  snapshot(): ArenaSnapshot {
    return {
      version: 1,
      config: structuredClone(this.config),
      ticks: this.time,
      bodies: structuredClone(this.bodies),
      pressed: { ...this.pressed },
      airborne: [...this.airborne],
      contacts: [...this.contacts],
      gas: this.gas.snapshot(),
    }
  }

  /** Release the match and all ability timers owned by this instance. */
  dispose() {
    this.gas.dispose()
  }
}
