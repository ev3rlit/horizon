import { z } from 'zod'
import { gateSchema, type WaitGate } from './suspension.js'
import { CommandError, fail, type Result } from './contracts.js'
import { tag } from './tags.js'
import { areaSchema } from './area.js'
import type { AbilityContext, AbilityRegistration } from './runtime.js'

const text = z.string().min(1)
const op = z.discriminatedUnion('op', [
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
export const abilityProgram = z.strictObject({ steps: z.array(op).min(1).max(512) })
type Step = z.infer<typeof op>
type ReadonlyStep<S> = S extends { op: 'wait' }
  ? {
      readonly op: 'wait'
      readonly until: WaitGate
      readonly interrupt?: readonly number[]
      readonly refund?: string
    }
  : S extends { op: 'commit' }
    ? { readonly op: 'commit'; readonly key: string; readonly parts?: readonly ('Cost' | 'Cooldown')[] }
    : Readonly<S>
export type CastStep = ReadonlyStep<Step>
const steps = (p: AbilityContext['parameters']) => p.steps as readonly CastStep[]
const requireResult = <T>(r: Result<T>) => {
  if (r.status !== 'Succeeded')
    throw new CommandError(r.failures[0].code, r.failures[0].path, r.status === 'Rejected')
  return r.value
}
function execute(context: AbilityContext, start: number) {
  const list = steps(context.parameters)
  for (let i = start; i < list.length; i++) {
    const step = list[i]
    // The target identity was fixed on acceptance. Its lifetime may have
    // ended during a flight or channel. Never redirect a lost hit to self.
    const target = context.combat.targetId
    if (target !== undefined && !requireResult(context.isTargetValid(target))) {
      requireResult(context.cancel())
      return
    }
    switch (step.op) {
      case 'wait':
        requireResult(context.suspend(i))
        return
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
          return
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
          const applied = context.applyTo(hit?.targetId ?? receiver, step.effect, {
            setByCaller,
            ...(hit && { combat: { origin: area!.origin, hit } }),
          })
          if (applied.status === 'Rejected') {
            if (step.onDenied === 'skip') continue
            requireResult(context.cancel())
            return
          }
          requireResult(applied)
        }
        break
      }
    }
  }
  requireResult(context.end())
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
    const payments = new Set<string>()
    for (const [i, step] of parsed.data.steps.entries()) {
      const at = 'steps.' + i + '.'
      switch (step.op) {
        case 'apply':
          try {
            library.effect(step.effect)
          } catch {
            fail('UnknownDefinition', at + 'effect')
          }
          if (step.to === 'target' && !library.requiresTarget) fail('MissingTarget', at + 'to')
          if (step.area) {
            if (!step.to) fail('MissingCenter', at + 'to')
            library.requireBody(step.to)
          }
          for (const name of Object.keys(step.values ?? {})) check(name, at + 'values.' + name)
          break
        case 'commit':
          payments.add(check(step.key, at + 'key', tag))
          if (step.parts && new Set(step.parts).size !== step.parts.length)
            fail('InvalidCommitParts', at + 'parts')
          break
        case 'cue':
          check(step.tag, at + 'tag')
          break
        case 'wait':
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
          if (step.refund && (!step.interrupt?.length || !payments.has(step.refund)))
            fail('UnknownPayment', at + 'refund')
          break
        case 'refund':
          check(step.key, at + 'key', tag)
          if (!payments.has(step.payment)) fail('UnknownPayment', at + 'payment')
      }
    }
  },
  execute: (context) => execute(context, 0),
  continuation: Object.freeze({
    requiresWait: true,
    gate(parameters: AbilityContext['parameters'], cursor: number) {
      const step = steps(parameters)[cursor]
      if (step?.op !== 'wait') fail('InvalidContinuation')
      return step.until
    },
    resume(context: AbilityContext, cursor: number, winner: number) {
      const step = steps(context.parameters)[cursor]
      if (step?.op !== 'wait') fail('InvalidContinuation')
      if (step.interrupt?.includes(winner)) {
        if (step.refund) requireResult(context.compensate(step.refund, 'Interrupt'))
        requireResult(context.cancel())
      } else execute(context, cursor + 1)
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
