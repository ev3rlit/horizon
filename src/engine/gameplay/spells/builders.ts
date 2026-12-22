import type { Seconds } from '../../composition/schema.js'
import { checkTree, freeze } from '../../declarations.js'
import type { AreaQuery } from '../abilities/area.js'
import type { WaitCondition } from '../abilities/suspension.js'
import {
  readAbility,
  readEffect,
  identify,
  problem,
  type Ability,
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
export const sequence = (...steps: Sequence): Step => fragment({ kind: 'sequence', steps })
export const race = (...steps: Branches): Step => fragment({ kind: 'race', steps })
export const parallel = (...steps: Branches): Step => fragment({ kind: 'parallel', steps })
export const repeat = (count: number, ...steps: Sequence): Step =>
  fragment({ kind: 'repeat', count, steps })
export const named = (label: string, step: Step): Step => fragment({ kind: 'named', label, step })
export const wait = (until: WaitCondition): Signal => fragment({ kind: 'wait', until })
export const after = (seconds: Seconds) => wait({ kind: 'delay', seconds })
export const onEvent = (tag: string) => wait({ kind: 'event', tag })
export const onTag = (tag: string, present = true) => wait({ kind: 'tag', tag, present })
export const interrupt = (signal: Signal): Step => fragment({ kind: 'interrupt', signal })
export const cost = (attribute: string, amount: number): Price => fragment({ attribute, amount })
export const mana = (amount: number) => cost('Mana', amount)
export const pay = (...costs: [Price, ...Price[]]): Payment => fragment({ kind: 'pay', costs })
export const currentPayment = () => 'current' as const
export const refund = (payment: ReturnType<typeof currentPayment>): Refund =>
  fragment({ kind: 'refund', payment })
export const onInterrupt = (action: Refund) => fragment({ kind: 'onInterrupt', action })
type TransactionPart = Step | ReturnType<typeof onInterrupt>
export function transaction(payment: Payment, ...body: [TransactionPart, ...TransactionPart[]]): Step {
  const steps: Step[] = []
  let handler: Refund | undefined
  for (const [i, part] of body.entries()) {
    if (part.kind !== 'onInterrupt') steps.push(part)
    else if (handler) problem('DuplicateHandler', ['transaction', i], 'One refund handler per payment')
    else handler = part.action
  }
  return fragment({ kind: 'transaction', payment, steps, ...(handler && { onInterrupt: handler }) })
}
export const cooldown = (seconds: Seconds, tag?: string): Step =>
  fragment({ kind: 'cooldown', seconds, ...(tag !== undefined && { tag }) })
export const self = () => 'owner' as const
export const target = () => 'target' as const
export const source = 'source' as const
export const radius = (
  radius: number,
  options: Partial<Omit<AreaQuery, 'radius'>> & { center?: 'owner' | 'target' } = {},
) => fragment({ kind: 'area', center: 'target', relation: 'enemy', ...options, radius } as const)

type HitOptions = { readonly cue?: string }
export function damage(amount: number): Impact
export function damage(to: Destination, amount: number, options?: HitOptions): Step
export function damage(to: Destination | number, amount?: number, options?: HitOptions): Step | Impact {
  if (typeof to === 'number') return fragment({ kind: 'damage', amount: to })
  return fragment({ kind: 'damage', to, amount: amount!, ...options })
}
export function change(attribute: string, delta: number): Impact
export function change(to: Destination, attribute: string, delta: number, options?: HitOptions): Step
export function change(
  to: Destination | string,
  key: string | number,
  delta?: number,
  options?: HitOptions,
): Step | Impact {
  if (typeof key === 'number') return fragment({ kind: 'change', attribute: to as string, delta: key })
  return fragment({ kind: 'change', to: to as Destination, attribute: key, delta: delta!, ...options })
}
export const explosion = (to: ReturnType<typeof radius>, impact: Impact, options?: HitOptions): Step =>
  fragment({ ...impact, to, ...options })
export const apply = (
  to: Destination,
  effect: string | Effect,
  options: { stacks?: number; onDenied?: 'skip' | 'stop' } = {},
): Step => fragment({ kind: 'apply', to, effect, ...options })
export const grantTag = (tag: string) => fragment({ kind: 'grantTag', tag })
export const cue = (tag: string) => fragment({ kind: 'cue', tag })
export const duration = (seconds: Seconds) => fragment({ kind: 'duration', seconds })
export const every = (seconds: Seconds, ...changes: [Impact, ...Impact[]]) =>
  fragment({ kind: 'every', seconds, changes })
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
export const whileCasting = (...grants: [Tag, ...Tag[]]) => fragment({ kind: 'whileCasting', grants })
export const onComplete = (...steps: Sequence) => fragment({ kind: 'onComplete', steps })
export type AbilityPart = Step | ReturnType<typeof name | typeof whileCasting | typeof onComplete>
export function ability(...[first, ...rest]: Parts<AbilityPart>): Ability {
  const id = typeof first === 'string' ? first : undefined
  const parts = typeof first === 'string' ? rest : [first, ...rest]
  checkTree(parts)
  const steps: Step[] = [],
    tags: string[] = [],
    completion: Step[] = []
  let title: string | undefined
  for (const [i, part] of parts.entries()) {
    switch (part.kind) {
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
    ...(tags.length && { whileCasting: tags }),
    ...(completion.length && { onComplete: completion }),
  })
}
