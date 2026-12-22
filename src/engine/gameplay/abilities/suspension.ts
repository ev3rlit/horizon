import { z } from 'zod'
import { fail, type Result } from './contracts.js'
import type { AbilityContext, AbilitySystem } from './runtime.js'
import {
  AllTask,
  AnyTask,
  WaitAttributeTask,
  WaitDelayTask,
  WaitEffectEndTask,
  WaitEventTask,
  WaitInputTask,
  WaitNoticeTask,
  WaitTagTask,
  type TaskLike,
} from './tasks.js'
import { tag } from './tags.js'

const text = z.string().min(1)
const pos = z.int().positive()
const index = z.int().nonnegative()
export const conditionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('delay'), seconds: z.number().positive() }),
  z.strictObject({ kind: z.literal('event'), tag: text }),
  z.strictObject({
    kind: z.literal('input'),
    tag: text,
    transition: z.enum(['Started', 'Released', 'Cancelled']),
  }),
  z.strictObject({ kind: z.literal('tag'), tag: text, present: z.boolean().optional() }),
  z.strictObject({
    kind: z.literal('attribute'),
    attribute: text,
    comparison: z.enum(['AtOrBelow', 'AtOrAbove']),
    threshold: z.number(),
  }),
  z.strictObject({ kind: z.literal('notice'), name: text }),
  z.strictObject({ kind: z.literal('effectEnd'), id: pos }),
])
export const gateSchema = z.strictObject({
  mode: z.enum(['all', 'any']),
  payment: text.optional(),
  conditions: z.array(conditionSchema).min(1).max(64),
})
export type WaitCondition = Readonly<z.infer<typeof conditionSchema>>
export type WaitGate = {
  readonly mode: 'all' | 'any'
  readonly conditions: readonly WaitCondition[]
  /** This suspension belongs to a paid transaction in the current cast. */
  readonly payment?: string
}

/** Rebinding a wait only reconstructs subscriptions. No entry code, costs,
 * cues or random draws execute until an unfinished condition succeeds. */
export interface AbilityContinuation {
  /** Each active cast must have a saved wait at a checkpoint boundary. */
  readonly requiresWait?: boolean
  /** Opt in to simultaneous cursors. Validate their joint reachability
   * at both checkpoint boundaries, before any subscriptions are rebound. */
  validatePending?(parameters: AbilityContext['parameters'], cursors: readonly number[]): void
  gate(parameters: AbilityContext['parameters'], cursor: number): WaitGate
  resume(context: AbilityContext, cursor: number, winner: number): void
}
export const waitSchema = z.strictObject({
  activation: pos,
  cursor: index,
  payment: text.optional(),
  completed: z.array(index),
  timers: z.array(z.strictObject({ index, id: pos, due: z.number().positive() })),
})
export type SavedWait = z.infer<typeof waitSchema>
export type TimerToken = SavedWait['timers'][number]
type Schedule = (timer: TimerToken, callback: () => void, cancel?: () => void) => Result<() => void>

export function checkedGate(input: WaitGate) {
  const parsed = gateSchema.safeParse(input)
  if (!parsed.success) fail('InvalidWait', parsed.error.issues[0].path.join('.'))
  if (parsed.data.payment) tag(parsed.data.payment)
  for (const c of parsed.data.conditions) {
    if ('tag' in c) tag(c.tag)
    if ('attribute' in c) tag(c.attribute)
  }
  return parsed.data
}

export function bindGate(
  owner: AbilitySystem,
  gate: WaitGate,
  state: SavedWait,
  restoring: boolean,
  schedule: Schedule,
  resume: (index: number) => void,
  remove: () => void,
) {
  const remaining: TaskLike[] = []
  const done = new Set(state.completed)
  const clocks = new Map(state.timers.map((t) => [t.index, t]))
  if (
    done.size !== state.completed.length ||
    [...done].some((i) => i >= gate.conditions.length) ||
    (gate.mode === 'any' && done.size) ||
    done.size === gate.conditions.length ||
    clocks.size !== state.timers.length
  )
    fail('InvalidContinuation')
  let winner = -1
  const build = (condition: WaitCondition, index: number): TaskLike => {
    switch (condition.kind) {
      case 'delay': {
        const timer = clocks.get(index) ?? { index, id: 0, due: owner.time + condition.seconds }
        if (
          restoring &&
          (!clocks.delete(index) ||
            timer.due <= owner.time ||
            timer.due > owner.time + condition.seconds)
        )
          fail('InvalidTimer')
        if (!restoring) state.timers.push(timer)
        return new WaitDelayTask(
          {
            time: owner.time,
            scheduleTask: (_, cb, cancel) => schedule(timer, cb, cancel),
          },
          timer.due - owner.time,
        )
      }
      case 'event':
        return new WaitEventTask(owner.events, condition.tag)
      case 'input':
        return new WaitInputTask(owner.inputs, condition.tag, condition.transition)
      case 'tag':
        return new WaitTagTask(owner, condition.tag, condition.present)
      case 'attribute':
        return new WaitAttributeTask(
          owner,
          condition.attribute,
          condition.comparison,
          condition.threshold,
        )
      case 'notice':
        return new WaitNoticeTask(owner, condition.name)
      case 'effectEnd': {
        const ref = owner.snapshot().effects.find((e) => e.handle.id === condition.id)
        if (!ref) fail('InactiveEffect')
        return new WaitEffectEndTask(owner, ref.handle)
      }
    }
  }
  for (const [index, c] of gate.conditions.entries()) {
    if (done.has(index)) continue
    const child = build(c, index)
    child.onTerminal(() => {
      if (child.state !== 'Completed') return
      winner = index
      state.completed.push(index)
      if (c.kind === 'delay') state.timers = state.timers.filter((t) => t.index !== index)
    })
    remaining.push(child)
  }
  if (clocks.size) fail('InvalidTimer')
  const task = gate.mode === 'all' ? new AllTask(remaining) : new AnyTask(remaining)
  task.onTerminal(() => {
    remove()
    if (task.state === 'Completed') resume(winner)
  })
  return task
}
