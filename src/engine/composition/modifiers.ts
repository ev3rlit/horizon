import { z } from 'zod'
import { EngineFault, issue } from '../result.js'
import { id } from './schema.js'
import type { Action, Instruction, Layout } from './plan.js'

export const modifierSchema = z.strictObject({
  id: id.optional(),
  source: id,
  owner: id,
  generation: z.int().positive(),
  targetOwned: z.boolean(),
  rule: z.string(),
  start: z.int().nonnegative(),
  end: z.int().positive(),
  amount: z.number(),
  pulse: z.boolean(),
})
export type Modifier = z.infer<typeof modifierSchema>
export type EffectChange = Readonly<{
  kind:
    | 'apply'
    | 'evict'
    | 'refresh'
    | 'replace'
    | 'expire'
    | 'cancel'
    | 'dispel'
    | 'ownerRemoved'
    | 'targetRemoved'
  time: number
  target: string
  amount: number
  rule: string
  owner: string
  source: string
  id?: string
}>
export type Write = { op: Extract<Instruction, { slot: number }>; value: number }

export function notify(
  queue: EffectChange[],
  kind: EffectChange['kind'],
  time: number,
  target: string,
  modifier: Modifier,
) {
  const { id, source, owner, rule, amount } = modifier
  queue.push(Object.freeze({ kind, time, target, rule, source, owner, amount, ...(id && { id }) }))
}

export function contribution(m: Modifier, now: number) {
  if (!m.pulse) return m.amount
  const u = (now - m.start) / (m.end - m.start)
  return m.amount * ((1 - Math.cos(2 * Math.PI * u)) / 2)
}

export function constrain(layout: Layout, slot: number, value: number) {
  const bounds = layout.bounds[slot]
  return bounds ? Math.min(bounds.max, Math.max(bounds.min, value)) : value
}

/** Stage locally. A non-finite sum or exhausted capacity must not leak any
 * write, notification or sound from another branch at this same stage. */
export function prepareWrites(
  action: Action,
  writes: Write[],
  layout: Layout,
  now: number,
  generation: number,
  bases: Float64Array,
  modifiers: Map<number, Modifier[]>,
  count: number,
  changes?: EffectChange[],
) {
  const pending = new Map<number, { base: number; list: Modifier[] }>()
  let removed = false
  for (const { op, value } of writes) {
    const { slot } = op
    const key = layout.names[slot]
    let row = pending.get(slot)
    if (!row) {
      row = { base: bases[slot], list: modifiers.get(slot)?.slice() ?? [] }
      pending.set(slot, row)
    }
    const { list } = row
    function drop(index: number, kind: EffectChange['kind']) {
      const [item] = list.splice(index, 1)
      if (changes) notify(changes, kind, now / 1e6, key, item)
      count--
      removed = true
    }
    const validate = (amount: number) => {
      if (!Number.isFinite(amount))
        throw new EngineFault(issue('math.nonFinite', { path: op.path, context: { target: key } }))
      return amount
    }
    if (op.kind === 'boost') {
      const policy = op.policy
      const targetOwned = policy?.owner === 'target'
      let layer: Modifier = {
        source: action.entity,
        generation,
        owner: targetOwned ? key.split('.')[0] : action.entity,
        targetOwned,
        rule: action.id,
        start: now,
        end: now + op.duration,
        amount: value,
        pulse: op.pulse,
        ...(policy && { id: policy.id }),
      }
      let refresh = false
      if (policy) {
        const first = list.findIndex((item) => item.id === policy.id)
        if (first >= 0) {
          const mode = policy.mode
          if (mode.kind === 'refresh') {
            layer = { ...list[first], start: now, end: now + op.duration }
            list.splice(first, 1)
            count--
            removed = refresh = true
          } else if (mode.kind === 'replace') drop(first, 'replace')
          else if (
            mode.kind === 'stack' &&
            list.filter((item) => item.id === policy.id).length >= mode.limit
          )
            drop(first, 'evict')
        }
      }
      if (++count > 16384) throw new EngineFault(issue('effect.capacity', { path: op.path }))
      list.push(layer)
      if (changes) notify(changes, refresh ? 'refresh' : 'apply', now / 1e6, key, layer)
    } else if ('id' in op) {
      for (let i = 0; i < list.length;) {
        const m = list[i]
        if (
          m.id === op.id &&
          (op.kind === 'dispel' || (action.entity === m.source && generation === m.generation))
        )
          drop(i, op.kind)
        else i++
      }
    } else
      row.base = constrain(layout, slot, validate(op.kind === 'increment' ? row.base + value : value))
    let total = row.base
    for (const modifier of list) total += contribution(modifier, now)
    validate(total)
  }
  return { pending, count, removed }
}
