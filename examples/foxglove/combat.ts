import { z } from 'zod'
import { records, type Simulation } from '../../packages/engine/src/composition/index'
import { connectMissiles } from './missiles'
import {
  AbilityRuntime,
  gameplay,
  attributeSet,
  spells as s,
  type AbilitySystem,
  type Result,
} from '../../packages/engine/src/gameplay/index'

// Only spawn identity, movement and the actor reference belong to the
// formation. Health and the four status lifetimes live on the actor.
const number = z.number()
const position = z.object({ x: number, z: number })
const creature = position.extend({
  id: z.int().nonnegative(),
  owner: z.int().positive(),
  kind: z.enum(['imp', 'cap', 'bat', 'bud', 'elder']),
  elite: z.boolean(),
  reload: number,
})
const blessing = z.enum([
  'bolt',
  'wisp',
  'nova',
  'chain',
  'ice',
  'shell',
  'comet',
  'thorn',
  'power',
  'haste',
  'heart',
  'magnet',
])
const schema = z
  .strictObject({
    seed: z.int(),
    serial: z.int().nonnegative(),
    wave: z.int().min(0).max(4),
    wells: z.array(position.extend({ used: z.boolean() })).max(32),
    fields: z
      .array(
        position.extend({
          kind: z.enum(['ice', 'comet']),
          r: number.positive(),
          life: number.positive(),
        }),
      )
      .max(128),
    spawn: number,
    warning: number.nonnegative(),
    nextSlam: number,
    target: position,
    enemies: z.array(creature).max(88),
    drops: z.array(position.extend({ xp: number.nonnegative() })).max(65536),
    choices: z.array(blessing).max(3),
  })
  .refine(
    (data) =>
      new Set(data.enemies.map((e) => e.id)).size === data.enemies.length &&
      new Set(data.enemies.map((e) => e.owner)).size === data.enemies.length &&
      new Set(data.choices).size === data.choices.length,
  )

export const forest = records('Forest', 1, schema)
export const field = (wells: readonly { x: number; z: number }[]) =>
  forest.declare({
    seed: 41,
    serial: 0,
    wave: 0,
    wells: wells.map((w) => ({ ...w, used: false })),
    fields: [],
    spawn: 1.6,
    warning: 0,
    nextSlam: 0,
    target: { x: 0, z: 0 },
    enemies: [],
    drops: [],
    choices: [],
  })

const mark = (id: string, lifetime: number) =>
  s.effect(
    id,
    s.duration(s.milliseconds(lifetime)),
    s.change(id, 1),
    s.grantTag('State.' + id),
    s.stack({ by: s.source, maximum: 1, overflow: 'Refresh' }),
  )
const marks = {
  hit: mark('Flinch', 120),
  slow: mark('Frost', 520),
  burn: mark('Ember', 230),
  cut: mark('Thorn', 330),
}
const markNames = Object.keys(marks) as (keyof typeof marks)[]
export const ForestStrike = s.compose(
  s.impact,
  'Forest.Strike',
  s.append(s.apply(s.target(), marks.hit)),
)
export const BranchLightning = s.chain(ForestStrike, {
  reach: 10,
  jump: 5.8,
  hitsByLevel: [3, 4, 5, 6],
  alive: 'Health',
  amplify: { tag: 'State.Frost', multiplier: 2 },
})
export const forestContent = {
  ...s.catalog(
    s.impact,
    BranchLightning.hit,
    attributeSet(
      'Creature',
      { id: 'Health', base: 1 },
      ...Object.values(marks).map(({ id }) => ({ id, base: 0 })),
    ),
    ...Object.values(marks),
  ),
  actors: [{ id: 'Guardian', attributes: [], grants: [BranchLightning.hit.id] }],
}
export const forestRules = gameplay(forestContent)
export const abilities = AbilityRuntime.processor()
export const forestOptions = { processors: [abilities, forest] }
type Row = z.infer<typeof creature>
export type Enemy = Omit<Row, 'owner'> & {
  owner?: number
  hp: number
  hit: number
  slow: number
  burn: number
  cut: number
}
type Point = { x: number; z: number }
function take<T>(result: Result<T>) {
  if (result.status !== 'Succeeded' || result.notificationErrors.length)
    throw Error(JSON.stringify(result))
  return result.value
}

export function connectForest<T extends object>(sim: Simulation, host: T) {
  const board = sim.processor(forest),
    api = sim.processor(abilities),
    caster = api.actor('Guardian')
  const strike = caster.snapshot().abilities[0].handle
  const deployed = new Map<Enemy, AbilitySystem>()
  const apply = (actor: AbilitySystem, name: keyof typeof marks) =>
    take(actor.apply(marks[name].id, { source: caster }))
  function deploy(row: Enemy, restored = false): Enemy {
    const target = restored ? api.resolveSystem(row.owner!) : take(api.createSystem(['Creature']))
    if (!target || target === caster) throw Error('Missing creature')
    if (!restored) {
      take(target.setBase('Health', row.hp))
      for (const key of markNames) if (row[key] > 0) apply(target, key)
    } else target.read('Health')
    deployed.set(row, target)
    row.owner = target.id
    Object.defineProperty(row, 'hp', {
      enumerable: true,
      configurable: true,
      get: () => target.read('Health'),
      set: (value: number) => take(target.setBase('Health', value)),
    })
    for (const key of markNames)
      Object.defineProperty(row, key, {
        enumerable: true,
        configurable: true,
        get: () => target.read(marks[key].id),
        set: (value: number) => {
          if (value > 0) apply(target, key)
          else take(target.removeEffects({ definition: marks[key].id }))
        },
      })
    return row
  }
  for (const row of board.enemies) deploy(row as Enemy, true)
  if (api.resources().owners !== deployed.size + 1) throw Error('Creature roster mismatch')
  function replace(rows: Enemy[]) {
    const alive = new Set(rows)
    for (const [row, actor] of deployed)
      if (!alive.has(row)) {
        take(actor.dispose())
        deployed.delete(row)
      }
    for (const row of rows) if (!deployed.has(row)) deploy(row)
    board.enemies = rows as Row[]
  }
  function resolve(row: Enemy) {
    const actor = deployed.get(row)
    if (!actor) throw Error('Unknown target')
    return actor
  }
  const combat = {
    deploy,
    mark(row: Enemy, name: keyof typeof marks) {
      apply(resolve(row), name)
    },
    branches(origin: Point, level: number) {
      const formation = (board.enemies as Enemy[]).map((row) => ({
        actor: resolve(row),
        row,
        get center() {
          return [row.x, 0, row.z] as const
        },
      }))
      return s.chainHits(BranchLightning, api, level, [origin.x, 0, origin.z], formation)
    },
    strike(row: Enemy, power: number, spell: string, from: Point) {
      const target = resolve(row)
      const before = target.read('Health')
      take(
        caster.tryActivate(strike, target, {
          setByCaller: { 'Impact.Change': -power },
          combat: {
            sourceObject: spell,
            origin: [from.x, 0, from.z],
            hit: { targetId: target.id, point: [row.x, 0, row.z] },
          },
        }),
      )
      return before - target.read('Health')
    },
  }
  // Expose the live table through the existing frame API. The host itself
  // (readers, input and transient effects) is never written to a checkpoint.
  const view = Object.defineProperties(
    Object.assign(host, { combat }),
    Object.getOwnPropertyDescriptors(connectMissiles(sim)),
  ) as T & { combat: typeof combat } & ReturnType<typeof connectMissiles>
  for (const key of Object.keys(board) as (keyof typeof board)[]) {
    Object.defineProperty(view, key, {
      enumerable: true,
      get: () => board[key],
      set:
        key === 'enemies'
          ? replace
          : (value: never) => {
              board[key] = value
            },
    })
  }
  return view as typeof view & Omit<typeof board, 'enemies'> & { enemies: Enemy[] }
}
