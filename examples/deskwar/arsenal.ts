/** Desk War's portable gameplay declarations and session boundary. @module */
import { compileGame } from 'everlight-engine/composition'
import {
  AbilityRuntime,
  attributeSet,
  cast,
  contribution,
  effect,
  gameplay,
  query,
  scalar,
  type CastStep,
  type Result,
} from 'everlight-engine/gameplay'

export const roster = ['Stapler', 'Eraser', 'Pencil', 'Binder', 'Scissors', 'Clip'] as const
export type Troop = (typeof roster)[number]
export type Kind = Troop | 'HQ'
export const stats = {
  Stapler: {
    name: '스테이플러',
    role: '철심 사격',
    hp: 74,
    armor: 1,
    speed: 1.45,
    range: 5.6,
    damage: 15,
    period: 0.85,
    cost: 40,
    load: 4,
  },
  Eraser: {
    name: '지우개',
    role: '마모 장갑',
    hp: 160,
    armor: 9,
    speed: 1.35,
    range: 1.45,
    damage: 11,
    period: 1,
    cost: 30,
    load: 0,
  },
  Pencil: {
    name: '연필',
    role: '돌진',
    hp: 80,
    armor: 2,
    speed: 2.35,
    range: 1.95,
    damage: 24,
    period: 1.35,
    cost: 30,
    load: 3,
  },
  Binder: {
    name: '더블클립',
    role: '속박',
    hp: 104,
    armor: 3,
    speed: 1.8,
    range: 2.25,
    damage: 10,
    period: 2.7,
    cost: 35,
    load: 0,
  },
  Scissors: {
    name: '가위',
    role: '절단 · 공성',
    hp: 98,
    armor: 3,
    speed: 1.65,
    range: 1.85,
    damage: 17,
    period: 1.2,
    cost: 45,
    load: 0,
  },
  Clip: {
    name: '종이클립',
    role: '채집 · 보병',
    hp: 48,
    armor: 1,
    speed: 2.55,
    range: 1.2,
    damage: 7,
    period: 0.75,
    cost: 15,
    load: 0,
  },
  HQ: {
    name: '서류 본부',
    role: '생산',
    hp: 420,
    armor: 5,
    speed: 0,
    range: 0,
    damage: 0,
    period: 0,
    cost: 0,
    load: 0,
  },
}
const apply = (effect: string, to: 'target' | 'owner' = 'owner'): CastStep => ({
  op: 'apply',
  effect,
  to,
})
const commit: CastStep = { op: 'commit', key: 'Order' }
const wait = (seconds: number): CastStep => ({
  op: 'wait',
  until: { mode: 'all', conditions: [{ kind: 'delay', seconds }] },
})
const lock = (id: string, duration: number) => effect(id, { duration, grantedTags: ['Busy.' + id] })
const has = (...tags: string[]) => query({ op: 'Any', tags })
const free = query({ op: 'None', tags: ['State.Bound', 'State.Refill'] })
const body = (kind: Kind) => {
  const { hp, armor, load } = stats[kind]
  return attributeSet(
    'Body.' + kind,
    { id: 'Health', base: hp, min: 0, max: hp },
    { id: 'Armor', base: armor, min: 0 },
    { id: 'Load', base: load, min: 0, max: Math.max(1, load) },
  )
}
function weapon(kind: Troop) {
  const { damage, period, load } = stats[kind]
  const cooldown = 'Swing.' + kind
  return [
    body(kind),
    lock(cooldown, period),
    effect('Hit.' + kind, {
      modifiers: [
        {
          attribute: 'Health',
          operation: 'Add',
          magnitude: {
            kind: 'Attribute',
            attribute: 'Armor',
            from: 'Target',
            value: 'Current',
            coefficient: 1,
            preAdd: 0,
            postAdd: -damage,
            maximum: -2,
          },
        },
        { attribute: 'Armor', operation: 'Add', magnitude: scalar(-1), target: has('Body.Rubber') },
        ...(kind === 'Scissors'
          ? [
              {
                attribute: 'Health',
                operation: 'Add' as const,
                magnitude: scalar(-28),
                target: has('Body.Paper'),
              },
            ]
          : []),
      ],
    }),
    cast(
      'Attack.' + kind,
      { cooldown, requirements: free, costs: load ? [{ attribute: 'Load', amount: 1 }] : [] },
      commit,
      apply('Hit.' + kind, 'target'),
      ...(kind === 'Binder' ? [apply('Capture', 'target')] : []),
    ),
    ...(load
      ? [
          contribution('Fill.' + kind, 'Load', load),
          cast(
            'Refill.' + kind,
            { ownedTags: ['State.Refill'], triggers: [{ kind: 'GameplayEvent', tag: 'Action.Empty' }] },
            wait(kind === 'Pencil' ? 2 : 2.6),
            apply('Fill.' + kind),
          ),
        ]
      : []),
  ]
}
const production = (kind: Troop) => [
  cast(
    'Make.' + kind,
    {
      costs: [{ attribute: 'Stock', amount: stats[kind].cost }],
      cooldown: 'Assembly',
      ownedTags: ['Building.' + kind],
    },
    commit,
    wait(3),
    apply('Finish.' + kind),
  ),
  contribution('Finish.' + kind, 'Ready.' + kind, 1),
  contribution('Launch.' + kind, 'Ready.' + kind, -1),
]
const processor = AbilityRuntime.processor()
const declaration = gameplay({
  definitions: [
    body('HQ'),
    ...roster.flatMap(weapon),
    ...roster.flatMap(production),
    attributeSet(
      'Store',
      { id: 'Stock', base: 65, min: 0 },
      ...roster.map((k) => ({ id: 'Ready.' + k, base: 0, min: 0 })),
    ),
    lock('Assembly', 3),
    lock('Sorting', 2),
    lock('Sprint', 5),
    lock('Snip', 2),
    effect('Rubber', { durationType: 'Infinite', grantedTags: ['Body.Rubber'] }),
    effect('Paper', { durationType: 'Infinite', grantedTags: ['Body.Paper'] }),
    effect('Capture', { duration: 1.6, grantedTags: ['State.Bound'], assetTags: ['Tie'] }),
    effect('Release', { removeEffectsQuery: has('Tie') }),
    cast(
      'Cut',
      { cooldown: 'Snip', targetRequirements: has('State.Bound') },
      commit,
      apply('Release', 'target'),
    ),
    contribution('Soak', 'Armor', -4, { duration: 4, grantedTags: ['State.Wet'] }),
    effect('Dash', { duration: 0.6, grantedTags: ['State.Dash'] }),
    cast('Charge', { requirements: free, cooldown: 'Sprint' }, commit, apply('Dash')),
    contribution('Bundle', 'Stock', 6),
    cast('Gather', { requirements: free, cooldown: 'Sorting' }, commit, apply('Bundle', 'target')),
    contribution('Budget', 'Stock', 2, { durationType: 'Infinite', period: 4 }),
  ],
  actors: ['Blue', 'Red'].map((id) => ({
    id,
    attributes: ['Body.HQ', 'Store'],
    grants: roster.map((k) => 'Make.' + k),
  })),
})
const plan = compileGame(declaration, { processors: [processor] })
export type Actor = ReturnType<AbilityRuntime['actor']>
export function accept<T>(r: Result<T>) {
  if (r.status !== 'Succeeded' || r.notificationErrors.length) throw Error(JSON.stringify(r))
  return r.value
}
export const tagged = (a: Actor, tag: string) => a.readTagCount(tag) > 0
export function activate(a: Actor, id: string, target?: Actor) {
  const [handle] = a.readGrants({ definition: id })
  if (!handle) return false
  const result = a.tryActivate(handle, target)
  if (result.status === 'Rejected') return false
  accept(result)
  return true
}
export function openDesk() {
  const run = plan.create()
  const gas = run.processor(processor)
  function recruit(k: Troop) {
    const a = accept(gas.createSystem(['Body.' + k]))
    accept(a.grant('Attack.' + k))
    if (stats[k].load) accept(a.grant('Refill.' + k))
    if (k === 'Pencil') accept(a.grant('Charge'))
    if (k === 'Eraser') accept(a.apply('Rubber'))
    if (k === 'Scissors') accept(a.grant('Cut'))
    return a
  }
  const bases = [gas.actor('Blue'), gas.actor('Red')]
  for (const base of bases) {
    accept(base.apply('Paper'))
    accept(base.apply('Budget'))
  }
  return { run, bases, recruit }
}
