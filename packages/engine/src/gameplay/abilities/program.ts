import { z } from 'zod'
import { gateSchema, type WaitGate } from './suspension.js'
import { CommandError, fail, type Result } from './contracts.js'
import { tag } from './tags.js'
import { areaSchema } from './area.js'
import { branches, dominates, validateCursors, type Branch } from './branches.js'
import type { AbilityContext, AbilityRegistration } from './runtime.js'

const text = z.string().min(1)
export const instructionLimit = 512
const op = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('fork'),
    mode: z.enum(['all', 'any']),
    lengths: z.array(z.int().positive().max(instructionLimit)).min(2).max(64),
  }),
  z.strictObject({
    op: z.literal('commit'),
    key: text,
    parts: z
      .array(z.enum(['Cost', 'Cooldown']))
      .min(1)
      .max(2)
      .optional(),
  }),
  z.strictObject({
    op: z.literal('apply'),
    effect: text,
    to: z.enum(['owner', 'target']).optional(),
    area: areaSchema.optional(),
    stacks: z.int().positive().max(instructionLimit).optional(),
    values: z.record(text, z.number()).optional(),
    onDenied: z.enum(['skip', 'stop']).optional(),
  }),
  z.strictObject({ op: z.literal('cue'), tag: text }),
  z.strictObject({ op: z.literal('refund'), payment: text, key: text }),
  z.strictObject({
    op: z.literal('wait'),
    until: gateSchema,
    interrupt: z.array(z.int().nonnegative()).optional(),
    refund: text.optional(),
  }),
])
export const abilityProgram = z.strictObject({ steps: z.array(op).min(1).max(instructionLimit) })
type Step = z.infer<typeof op>
type ReadonlyStep<S> = S extends { op: 'fork' }
  ? { readonly op: 'fork'; readonly mode: 'all' | 'any'; readonly lengths: readonly number[] }
  : S extends { op: 'wait' }
    ? {
        readonly op: 'wait'
        readonly until: WaitGate
        readonly interrupt?: readonly number[]
        readonly refund?: string
      }
    : S extends { op: 'commit' }
      ? {
          readonly op: 'commit'
          readonly key: string
          readonly parts?: readonly ('Cost' | 'Cooldown')[]
        }
      : Readonly<S>
/** One step of an ability declared with `cast`: commit its costs, apply an
 * effect, send a cue, refund a payment, wait, or fork. Write it as plain data. */
export type CastStep = ReadonlyStep<Step>
export const instructionCost = (step: CastStep) => (step.op === 'apply' ? (step.stacks ?? 1) : 1)
const steps = (p: AbilityContext['parameters']) => p.steps as readonly CastStep[]
const requireResult = <T>(r: Result<T>) => {
  if (r.status !== 'Succeeded')
    throw new CommandError(r.failures[0].code, r.failures[0].path, r.status === 'Rejected')
  return r.value
}
function execute(context: AbilityContext, resume?: { cursor: number; winner: number }) {
  const list = steps(context.parameters)
  const tree = branches(list)
  // Each live leaf has one wait. No stack, closure, or partially run
  // instruction is serialized. A joined arm leaves no cursor behind.
  function finishFork(index: number) {
    const fork = tree.forks.get(index)!
    for (const cursor of requireResult(context.pendingWaits())) {
      if (cursor <= index || cursor >= fork.after) continue
      if (fork.mode === 'all') return false
      requireResult(context.cancelWait(cursor))
    }
    return true
  }
  function run(block: Branch, start: number): 'done' | 'pending' | 'cancelled' {
    for (let i = start; i < block.end; i++) {
      const step = list[i]
      // The target identity was fixed on acceptance. Its lifetime may have
      // ended during a flight or channel. Never redirect a lost hit to self.
      const target = context.combat.targetId
      if (
        i !== resume?.cursor &&
        target !== undefined &&
        !requireResult(context.isTargetValid(target))
      ) {
        requireResult(context.cancel())
        return 'cancelled'
      }
      switch (step.op) {
        case 'fork': {
          const fork = tree.forks.get(i)!
          let pending = false
          for (const arm of fork.children) {
            const state = run(arm, arm.start)
            if (state === 'cancelled') return state
            if (state === 'done' && step.mode === 'any') {
              if (pending) finishFork(i)
              pending = false
              break
            }
            if (state === 'pending') pending = true
          }
          if (pending) return 'pending'
          i = fork.after - 1
          break
        }
        case 'wait': {
          const winner = i === resume?.cursor ? resume.winner : requireResult(context.waitAt(i))
          if (winner === null) return 'pending'
          if (step.interrupt?.includes(winner)) {
            if (step.refund) requireResult(context.compensate(step.refund, 'Interrupt'))
            requireResult(context.cancel())
            return 'cancelled'
          }
          break
        }
        case 'cue':
          requireResult(context.emitCue(step.tag))
          break
        case 'refund':
          requireResult(context.compensate(step.payment, step.key))
          break
        case 'commit': {
          const paid = context.commit(step.key, step.parts)
          if (paid.status === 'Rejected') {
            requireResult(context.cancel())
            return 'cancelled'
          }
          requireResult(paid)
          break
        }
        case 'apply': {
          const receiver =
            step.to === 'owner'
              ? context.ownerId
              : (target ?? (step.to === 'target' ? fail('MissingTarget') : context.ownerId))
          const area = step.area && requireResult(context.selectArea(step.to!, step.area))
          const setByCaller = { ...context.caller, ...step.values }
          // Resolve the recipient list once per impact. Each effect still has
          // its own application requirements, immunity and commit boundary.
          for (const hit of area?.hits ?? [undefined]) {
            for (let n = 0; n < (step.stacks ?? 1); n++) {
              const applied = context.applyTo(hit?.targetId ?? receiver, step.effect, {
                setByCaller,
                ...(hit && { combat: { origin: area!.origin, hit } }),
              })
              if (applied.status === 'Rejected') {
                if (step.onDenied === 'skip') break
                requireResult(context.cancel())
                return 'cancelled'
              }
              requireResult(applied)
            }
          }
          break
        }
      }
    }
    return 'done'
  }
  let i = resume?.cursor ?? 0
  let block = tree.enclosing[i]
  while (run(block, i) === 'done') {
    if (!block.join) {
      requireResult(context.end())
      return
    }
    if (!finishFork(block.join.index)) return
    i = block.join.after
    block = block.join.parent
  }
}

/** Public registration, linked like a user implementation. The linear
 * instruction position is both the diagnostic address and the resume key. */
export const sequenceAbility: AbilityRegistration = Object.freeze<AbilityRegistration>({
  validate(parameters, library) {
    const parsed = abilityProgram.safeParse(parameters)
    if (!parsed.success) fail('InvalidProgram', parsed.error.issues[0].path.join('.'))
    const check = (
      value: string,
      path: string,
      validate: (name: string) => string = library.checkTag,
    ) => {
      try {
        return validate(value)
      } catch (error) {
        if (error instanceof CommandError) fail(error.code, path)
        throw error
      }
    }
    const { enclosing } = branches(steps(parameters))
    const payments = new Map<string, { arm: Branch; cost: boolean }[]>()
    const priced = new Set(library.costs.flatMap((c) => (c.payment ? [c.payment] : [])))
    let total = 0
    for (const [i, step] of parsed.data.steps.entries()) {
      const at = 'steps.' + i + '.'
      if ((total += instructionCost(step)) > instructionLimit) fail('ProgramLimit', 'steps.' + i)
      const available = (key: string, requireCost = false) =>
        payments
          .get(key)
          ?.some(({ arm, cost }) => (!requireCost || cost) && dominates(arm, enclosing[i]))
      switch (step.op) {
        case 'apply': {
          let maxStacks: number
          try {
            maxStacks = library.effect(step.effect).data.stacking.maxStacks
          } catch {
            fail('UnknownDefinition', at + 'effect')
          }
          if ((step.stacks ?? 1) > maxStacks) fail('InvalidStacks', at + 'stacks')
          if (step.to === 'target' && !library.requiresTarget) fail('MissingTarget', at + 'to')
          if (step.area) {
            if (!step.to) fail('MissingCenter', at + 'to')
            library.requireBody(step.to)
          }
          for (const name of Object.keys(step.values ?? {})) check(name, at + 'values.' + name)
          break
        }
        case 'commit': {
          const key = check(step.key, at + 'key', tag)
          const cost = !step.parts || step.parts.includes('Cost')
          if (cost) priced.delete(key)
          const sources = payments.get(key) ?? []
          sources.push({ arm: enclosing[i], cost })
          payments.set(key, sources)
          if (step.parts && new Set(step.parts).size !== step.parts.length)
            fail('InvalidCommitParts', at + 'parts')
          break
        }
        case 'cue':
          check(step.tag, at + 'tag')
          break
        case 'wait':
          if (
            step.until.payment &&
            (!available(step.until.payment, true) || (step.refund && step.refund !== step.until.payment))
          )
            fail('UnknownPayment', at + 'until.payment')
          for (const [n, condition] of step.until.conditions.entries()) {
            const path = at + 'until.conditions.' + n + '.'
            if ('tag' in condition) check(condition.tag, path + 'tag')
            if (condition.kind === 'attribute') {
              check(condition.attribute, path + 'attribute', tag)
              if (!library.hasAttribute(condition.attribute))
                fail('MissingAttribute', path + 'attribute')
            }
          }
          if (
            step.interrupt &&
            (step.until.mode !== 'any' || step.interrupt.some((n) => n >= step.until.conditions.length))
          )
            fail('InvalidInterrupt', at + 'interrupt')
          if (step.refund && (!step.interrupt?.length || !available(step.refund)))
            fail('UnknownPayment', at + 'refund')
          break
        case 'refund':
          check(step.key, at + 'key', tag)
          if (!available(step.payment)) fail('UnknownPayment', at + 'payment')
      }
    }
    if (priced.size) fail('UnknownPayment', 'steps')
  },
  execute: (context) => execute(context),
  continuation: Object.freeze({
    requiresWait: true,
    validatePending(parameters: AbilityContext['parameters'], cursors: readonly number[]) {
      validateCursors(steps(parameters), cursors)
    },
    gate(parameters: AbilityContext['parameters'], cursor: number) {
      const step = steps(parameters)[cursor]
      if (step?.op !== 'wait') fail('InvalidContinuation')
      return step.until
    },
    resume(context: AbilityContext, cursor: number, winner: number) {
      const step = steps(context.parameters)[cursor]
      if (step?.op !== 'wait') fail('InvalidContinuation')
      execute(context, { cursor, winner })
    },
  }),
  dependencies(parameters) {
    const reads: string[] = [],
      emits: string[] = []
    for (const step of steps(parameters)) {
      if (step.op === 'apply') {
        reads.push('Effect.' + step.effect)
        if (step.area) reads.push('Target.Body')
      }
      if (step.op === 'cue') emits.push(step.tag)
      if (step.op === 'wait')
        for (const c of step.until.conditions) {
          reads.push(
            'tag' in c ? c.tag : 'attribute' in c ? c.attribute : c.kind === 'notice' ? c.name : c.kind,
          )
        }
    }
    return { reads, writes: [], emits }
  },
})
