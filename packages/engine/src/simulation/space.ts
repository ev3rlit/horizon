import { z } from 'zod'
import { freeze } from '../declarations.js'
import type { Arena, ArenaEvent, Seat, Intent, JointAction } from './arena.js'
import { collection, compile, execute, field, inputs } from '../operation/index.js'
import type { TrainingSpace } from '../hosting/training.js'

export const ARENA_SPACE = 'arena-v1'
export const seats = ['blue', 'red'] as const
export type Joint = Record<Seat, number>
export type View = { observation: number[]; mask: boolean[] }
const skills = ['wait', 'attack', 'dash']
const dirs = ['idle', 'e', 'ne', 'n', 'nw', 'w', 'sw', 's', 'se']
const axes = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
]
const fields = [
  'hp',
  'energy',
  ...[0, 1, 2, 3].flatMap((i) => ['x', 'y', 'hp'].map((k) => 'e' + i + '.' + k)),
  'hits',
  'valid0',
  'valid1',
  'valid2',
  'valid3',
]
export const arenaSpace: TrainingSpace = freeze({
  protocol: 1 as const,
  task: ARENA_SPACE,
  fields: seats.flatMap((s) => fields.map((f) => s + '.' + f)),
  seats: seats.map((name) => ({ name, actions: dirs.flatMap((d) => skills.map((k) => d + '.' + k)) })),
})

const bounded = z.number().min(-1).max(1)
const input = z.strictObject({
  move: z.tuple([bounded, bounded]),
  skill: z.union([z.literal(0), z.literal(1), z.literal(2)]),
})
/** Convert analog movement to a unit disk and validate a single edge-triggered skill. */
export function intent(value: Intent): Intent {
  const {
    move: [x, y],
    skill,
  } = input.parse(value)
  const m = Math.max(1, Math.hypot(x, y))
  return { move: [x / m, y / m], skill }
}
/** Decode one direction-major Discrete(27) value into the common continuous input space. */
export function decodeAction(action: number): Intent {
  if (!Number.isInteger(action) || action < 0 || action >= 27) throw RangeError('simulation.action')
  const [x, y] = axes[Math.floor(action / 3)]
  return intent({ move: [x, y], skill: (action % 3) as Intent['skill'] })
}
/** Latch the first press since the last sample and hold only the latest movement. */
export function deviceInput() {
  let held = 0,
    pending: Intent['skill'] = 0,
    move: Intent['move'] = [0, 0]
  return {
    /** Collect an input sample before a decision. */
    push(value: Intent) {
      const next = intent(value)
      move = next.move
      if (!held && !pending) pending = next.skill
      held = next.skill
    },
    /** Consume one press without rearming a held button. */
    read(): Intent {
      const skill = pending
      pending = 0
      return { move, skill }
    },
  }
}
type Actor = { x: number; y: number; hp: number }
type Enemy = Actor & { id: string; visible: boolean }
const actorSchema = z.object({ x: z.number(), y: z.number(), hp: z.number().min(0).max(100) })
const selfSchema = actorSchema.extend({ energy: z.number().min(0).max(100) })
const enemiesSchema = z.array(actorSchema.extend({ id: z.string().min(1), visible: z.boolean() }))
/** Project visible enemies in distance and stable ID order. The final four fields indicate valid rows. */
export function encodeView(self: Actor & { energy: number }, enemies: Enemy[], hits: number): number[] {
  selfSchema.parse(self)
  z.int().nonnegative().parse(hits)
  const rows = enemiesSchema
    .parse(enemies)
    .filter((e) => e.visible)
    .map((e) => {
      const x = e.x - self.x,
        y = e.y - self.y
      return { ...e, x, y, d: x * x + y * y }
    })
    .filter((e) => e.d <= 100)
    .sort((a, b) => a.d - b.d || (a.id < b.id ? -1 : a.id === b.id ? 0 : 1))
  const out = [self.hp / 100, self.energy / 100]
  for (let i = 0; i < 4; i++) {
    const e = rows[i]
    out.push(...(e ? [e.x / 10, e.y / 10, e.hp / 100] : [0, 0, 0]))
  }
  out.push(Math.min(10, hits) / 10, ...[0, 1, 2, 3].map((i) => Number(i < rows.length)))
  return out.map((n) => Math.fround(n) || 0)
}

export function views(arena: Arena, events: ArenaEvent[]): Record<Seat, View> {
  const state = arena.view()
  const get = (s: Seat) => {
    const id = s === 'blue' ? 'red' : 'blue'
    const observation = encodeView(
      state[s],
      [{ ...state[id], id, visible: arena.visible(s) }],
      events.filter((e) => e.kind === 'hit' && e.target === s).length,
    )
    const allowed = arena.allowed(s)
    const mask = dirs.flatMap(() => allowed)
    return { observation, mask }
  }
  return { blue: get('blue'), red: get('red') }
}
/** Chase the nearest visible enemy and strike whenever the public mask permits it. */
export function rule({ observation: o, mask }: View): number {
  if (mask[1]) return 1
  if (!o[15]) return 0
  return 3 * axes.findIndex(([x, y]) => x === Math.sign(o[2]) && y === Math.sign(o[3]))
}
export type Controller = { space: TrainingSpace; version: string; choose(view: View): number | Intent }
export function validateJoint(actions: Joint | JointAction, current: Record<Seat, View>): JointAction {
  if (!actions || Object.keys(actions).length !== 2 || !seats.every((s) => Object.hasOwn(actions, s)))
    throw Error('simulation.joint')
  const read = (s: Seat) => {
    const v = actions[s]
    const a = typeof v === 'number' ? decodeAction(v) : intent(v)
    if (!current[s].mask[typeof v === 'number' ? v : a.skill]) throw Error('simulation.mask')
    return a
  }
  return { blue: read('blue'), red: read('red') }
}
export type Outcome = 'blue' | 'red' | 'draw' | 'limit' | 'decision' | 'initial'
const damageInputs = { hits: z.array(z.object({ amount: z.number().nonnegative() })) }
const sum = compile(collection.sum(inputs(damageInputs).hits, field<number>('amount')), {
  inputs: damageInputs,
})
if (!sum.ok) throw Error(sum.error.code)
const damagePlan = sum.value
/** Score committed damage independently of rendering, controller and diagnostic log retention. */
export function score(
  events: ArenaEvent[],
  ticks: number,
  reason: Outcome,
  seat: Seat,
  victoryWeight = 1,
) {
  const total = (target: Seat) => {
    const hits = events.filter((e) => e.kind === 'hit' && e.target === target)
    if (!hits.length) return 0
    const result = execute(damagePlan, { inputs: { hits } })
    if (!result.ok) throw Error(result.error.code)
    return result.value
  }
  const enemy = seat === 'blue' ? 'red' : 'blue'
  const dealt = total(enemy),
    taken = total(seat)
  const outcome = reason === seat ? victoryWeight : reason === enemy ? -victoryWeight : 0
  return {
    dealt,
    taken,
    outcome,
    seconds: ticks / 120,
    reward: (dealt - taken) * 0.01 + outcome - (0.01 * ticks) / 120,
  }
}
