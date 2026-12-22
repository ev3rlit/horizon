import type { Seconds } from '../../composition/schema.js'
import { checkTree, freeze } from '../../declarations.js'
import type { AreaQuery } from '../abilities/area.js'
import type { AbilityState } from '../abilities/runtime.js'
import type { WaitCondition } from '../abilities/suspension.js'
import {
  readAbility,
  readEffect,
  identify,
  problem,
  type Ability,
  type Contribution,
  type Destination,
  type Effect,
  type EffectPart,
  type Impact,
  type Payment,
  type Parts,
  type Price,
  type Refund,
  type Signal,
  type Step,
} from './model.js'

/** Fragments can be reused inside other fragments. Only freeze our own
 * copy: a caller may still be editing an input object or a JSON document. */
function fragment<const T>(data: T): T {
  checkTree(data)
  return freeze(structuredClone(data))
}
type Sequence = [Step, ...Step[]]
type Branches = [Step, Step, ...Step[]]
type Action<K extends Step['kind']> = Extract<Step, { kind: K }>
type Amount = Impact & { readonly to?: never }
export const sequence = (...steps: Sequence): Action<'sequence'> => fragment({ kind: 'sequence', steps })
export const race = (...steps: Branches): Action<'race'> => fragment({ kind: 'race', steps })
export const parallel = (...steps: Branches): Action<'parallel'> => fragment({ kind: 'parallel', steps })
export const repeat = (count: number, ...steps: Sequence): Action<'repeat'> =>
  fragment({ kind: 'repeat', count, steps })
export const named = (label: string, step: Step): Action<'named'> =>
  fragment({ kind: 'named', label, step })
export const wait = <const C extends WaitCondition>(until: C) =>
  fragment({ kind: 'wait', until: until as Readonly<C> })
export const after = (seconds: Seconds) => wait({ kind: 'delay', seconds })
export const onEvent = (tag: string) => wait({ kind: 'event', tag })
export const onTag = (tag: string, present = true) => wait({ kind: 'tag', tag, present })
export const interrupt = (signal: Signal): Action<'interrupt'> => fragment({ kind: 'interrupt', signal })
export const cost = (attribute: string, amount: number): Price => fragment({ attribute, amount })
export const mana = (amount: number) => cost('Mana', amount)
export const pay = (...costs: [Price, ...Price[]]): Payment => fragment({ kind: 'pay', costs })
/** Debit and optionally start a named lock in the very same receipt. */
export const commit = (
  key: string,
  payment: Payment,
  options: { cooldown?: string | Effect } = {},
): Action<'commit'> => fragment({ kind: 'commit', key, payment, ...options })
export const currentPayment = () => 'current' as const
export const refund = (payment: ReturnType<typeof currentPayment>): Refund =>
  fragment({ kind: 'refund', payment })
export const onInterrupt = (action: Refund) => fragment({ kind: 'onInterrupt', action })
type TransactionPart = Step | ReturnType<typeof onInterrupt>
export function transaction(
  payment: Payment,
  ...body: [TransactionPart, ...TransactionPart[]]
): Action<'transaction'> {
  checkTree(body)
  const steps: Step[] = []
  let handler: Refund | undefined
  for (const [i, part] of body.entries()) {
    if (part.kind !== 'onInterrupt') steps.push(part)
    else if (handler) problem('DuplicateHandler', ['transaction', i], 'One refund handler per payment')
    else handler = part.action
  }
  return fragment({ kind: 'transaction', payment, steps, ...(handler && { onInterrupt: handler }) })
}
export const cooldown = (seconds: Seconds, tag?: string): Action<'cooldown'> =>
  fragment({ kind: 'cooldown', seconds, ...(tag !== undefined && { tag }) })
export const self = () => 'owner' as const
export const target = () => 'target' as const
/** Use the supplied target, or the owner for casts without a target. */
export const recipient = () => 'recipient' as const
export const source = 'source' as const
export const radius = (
  radius: number,
  options: Partial<Omit<AreaQuery, 'radius'>> & { center?: 'owner' | 'target' } = {},
) => fragment({ kind: 'area', center: 'target', relation: 'enemy', ...options, radius } as const)

type HitOptions = { readonly cue?: string }
export function damage(amount: number): Extract<Impact, { kind: 'damage' }>
export function damage(to: Destination, amount: number, options?: HitOptions): Action<'damage'>
export function damage(to: Destination | number, amount?: number, options?: HitOptions): Step | Impact {
  if (typeof to === 'number') return fragment({ kind: 'damage', amount: to })
  return fragment({ kind: 'damage', to, amount: amount!, ...options })
}
export function change(attribute: string, delta: number): Extract<Impact, { kind: 'change' }>
export function change(
  to: Destination,
  attribute: string,
  delta: number,
  options?: HitOptions,
): Action<'change'>
export function change(
  to: Destination | string,
  key: string | number,
  delta?: number,
  options?: HitOptions,
): Step | Impact {
  if (typeof key === 'number') return fragment({ kind: 'change', attribute: to as string, delta: key })
  return fragment({ kind: 'change', to: to as Destination, attribute: key, delta: delta!, ...options })
}
export const explosion = (
  to: ReturnType<typeof radius>,
  impact: Amount,
  options?: HitOptions,
): Action<'change' | 'damage'> => fragment({ ...impact, to, ...options })
export const apply = (
  to: Destination,
  effect: string | Effect,
  options: { stacks?: number; onDenied?: 'skip' | 'stop' } = {},
): Action<'apply'> => fragment({ kind: 'apply', to, effect, ...options })
export const grantTag = (tag: string) => fragment({ kind: 'grantTag', tag })
export const assetTag = (tag: string) => fragment({ kind: 'assetTag', tag })
export const unlessTargetHas = (...tags: [string, ...string[]]) =>
  fragment({ kind: 'unlessTargetHas', tags: tags as readonly string[] })
export const callerChange = (
  attribute: string,
  tag: string,
  bounds: { minimum?: number; maximum?: number; defaultValue?: number } = {},
): Extract<Contribution, { kind: 'callerChange' }> =>
  fragment({ kind: 'callerChange', attribute, tag, ...bounds })
export const execute = (
  id: string,
  parameters: AbilityState = {},
): Extract<EffectPart, { kind: 'execute' }> => fragment({ kind: 'execute', id, parameters })
export const cue = (tag: string) => fragment({ kind: 'cue', tag })
export const duration = (seconds: Seconds) => fragment({ kind: 'duration', seconds })
export const permanent = () => fragment({ kind: 'permanent' })
type Tick = Contribution & { readonly to?: never }
export const every = (
  seconds: Seconds,
  ...changes: [Tick, ...Tick[]]
): Extract<EffectPart, { kind: 'every' }> => fragment({ kind: 'every', seconds, changes })
export const stack = (options: Omit<Extract<EffectPart, { kind: 'stack' }>, 'kind'>) =>
  fragment({ kind: 'stack', ...options })
export function effect(...[first, ...rest]: Parts<EffectPart>): Effect {
  const id = typeof first === 'string' ? first : undefined
  return identify(id, readEffect, {
    version: 1,
    kind: 'effect',
    parts: id === undefined ? [first, ...rest] : rest,
  })
}

export const name = (value: string) => fragment({ kind: 'name', value })
type Tag = ReturnType<typeof grantTag>
export const whileCasting = (...grants: [Tag, ...Tag[]]) =>
  fragment({ kind: 'whileCasting', grants: grants as readonly Tag[] })
export const onComplete = (...steps: Sequence) =>
  fragment({ kind: 'onComplete', steps: steps as readonly Step[] })
export type AbilityPart =
  | Step
  | ReturnType<
      typeof name | typeof whileCasting | typeof onComplete | typeof assetTag | typeof unlessTargetHas
    >
export function ability(...[first, ...rest]: Parts<AbilityPart>): Ability {
  const id = typeof first === 'string' ? first : undefined
  const parts = typeof first === 'string' ? rest : [first, ...rest]
  checkTree(parts)
  const steps: Step[] = [],
    assetTags: string[] = [],
    blocked: string[] = [],
    tags: string[] = [],
    completion: Step[] = []
  let title: string | undefined
  for (const [i, part] of parts.entries()) {
    switch (part.kind) {
      case 'assetTag':
        assetTags.push(part.tag)
        break
      case 'unlessTargetHas':
        blocked.push(...part.tags)
        break
      case 'name':
        if (title !== undefined) problem('DuplicateName', [i], 'One display name per ability')
        title = part.value
        break
      case 'whileCasting':
        tags.push(...part.grants.map((t) => t.tag))
        break
      case 'onComplete':
        completion.push(...part.steps)
        break
      default:
        steps.push(part)
    }
  }
  return identify(id, readAbility, {
    version: 1,
    kind: 'ability',
    steps,
    ...(title !== undefined && { name: title }),
    ...(assetTags.length && { assetTags }),
    ...(blocked.length && { unlessTargetHas: blocked }),
    ...(tags.length && { whileCasting: tags }),
    ...(completion.length && { onComplete: completion }),
  })
}
