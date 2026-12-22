import { sameData } from '../../declarations.js'
import type { SourcePath } from '../../result.js'
import { cast } from '../abilities/authoring.js'
import type { CastStep } from '../abilities/program.js'
import type { WaitCondition } from '../abilities/suspension.js'
import type { Effects } from './effects.js'
import { problem, type Ability, type Destination, type Price, type Step } from './model.js'

export type Instruction = Readonly<{
  cursor: number
  path: readonly (string | number)[]
  iterations: readonly number[]
  step: CastStep
}>
type Scope = { key: string; handler: boolean; interruptible: boolean }
type Wait = Extract<Step, { kind: 'wait' | 'interrupt' }>
function isWait(step: Step): step is Wait {
  return step.kind === 'wait' || step.kind === 'interrupt'
}
function receiver(to: Destination) {
  if (typeof to === 'string') return { to }
  const { center, relation, radius, limit } = to
  return {
    to: center,
    area: { relation, radius, ...(limit !== undefined && { limit }) },
    onDenied: 'skip' as const,
  }
}

/** Emit only public CastStep instructions. Source locations are kept out
 * of the hot path and are available to tooling via inspect(). */
export function lowerAbility(recipe: Ability, effects: Effects, prefix: SourcePath) {
  const code: CastStep[] = [],
    instructions: Instruction[] = [],
    iterations: number[] = []
  const generated = new Map<Step, string>()
  const costs: (Price & { payment?: string })[] = []
  let base: readonly Price[] | undefined
  let payment = 0,
    inFork = 0,
    cooldown: string | undefined
  function emit(step: CastStep, path: SourcePath) {
    if (code.length >= 512)
      problem(
        'ProgramLimit',
        [...prefix, ...path],
        'A cast can contain up to 512 instructions after expansion',
      )
    instructions.push({ cursor: code.length, path, iterations: [...iterations], step })
    code.push(step)
  }
  function gate(arms: readonly Wait[], mode: 'all' | 'any', path: SourcePath, scope?: Scope) {
    const conditions: WaitCondition[] = [],
      interrupt: number[] = []
    for (const arm of arms) {
      if (arm.kind === 'interrupt') {
        interrupt.push(conditions.length)
        if (scope) scope.interruptible = true
        conditions.push(arm.signal.until)
      } else conditions.push(arm.until)
    }
    emit(
      {
        op: 'wait',
        until: { mode, conditions, ...(scope && { payment: scope.key }) },
        ...(interrupt.length && { interrupt }),
        ...(interrupt.length && scope?.handler && { refund: scope.key }),
      },
      path,
    )
  }
  function many(steps: readonly Step[], path: SourcePath, scope?: Scope) {
    for (const [i, step] of steps.entries()) lower(step, [...path, i], scope)
  }
  function lower(step: Step, path: SourcePath, scope?: Scope): void {
    switch (step.kind) {
      case 'named':
        return lower(step.step, [...path, 'step'], scope)
      case 'sequence':
        return many(step.steps, [...path, 'steps'], scope)
      case 'repeat':
        for (let i = 0; i < step.count; i++) {
          iterations.push(i)
          many(step.steps, [...path, 'steps'], scope)
          iterations.pop()
        }
        return
      case 'transaction': {
        const key = 'Payment.' + ++payment,
          price = step.payment.costs
        // Only an unconditional first payment gates activation. A payment
        // in a branch belongs to that arm and is tested when reached.
        if (payment === 1 && !inFork) {
          base = price
          costs.push(...price)
        } else if (!sameData(base, price)) {
          if (costs.length + price.length > 65536)
            problem('CostLimit', [...prefix, ...path, 'payment'], 'Too many expanded costs')
          for (const item of price) costs.push({ ...item, payment: key })
        }
        emit({ op: 'commit', key, parts: ['Cost'] }, [...path, 'payment'])
        const local: Scope = { key, handler: !!step.onInterrupt, interruptible: false }
        many(step.steps, [...path, 'steps'], local)
        if (local.handler) {
          if (!local.interruptible)
            problem(
              'UnreachableRefund',
              [...prefix, ...path, 'onInterrupt'],
              'This payment has no interrupt signal in its own scope',
            )
        }
        return
      }
      case 'wait':
      case 'interrupt':
        return gate([step], 'any', path, scope)
      case 'parallel':
      case 'race': {
        const mode = step.kind === 'race' ? 'any' : 'all'
        // A flat wait group needs only one cursor, even after a partial
        // all-of completion. Mixed branches get independent cursors.
        if (
          step.steps.every(isWait) &&
          (mode === 'any' || step.steps.every((arm) => arm.kind === 'wait'))
        )
          return gate(step.steps, mode, path, scope)
        const lengths: number[] = []
        emit({ op: 'fork', mode, lengths }, path)
        inFork++
        for (const [i, arm] of step.steps.entries()) {
          const before = code.length
          lower(arm, [...path, 'steps', i], scope)
          lengths.push(code.length - before)
        }
        inFork--
        return
      }
      case 'apply': {
        const count = step.stacks ?? 1
        const ref = step.effect
        if (typeof ref !== 'string' && count > 1) {
          const stack = ref.parts.find((p) => p.kind === 'stack')
          if (!stack || count > stack.maximum)
            problem(
              'InvalidStacks',
              [...prefix, ...path, 'stacks'],
              'The requested stack count exceeds this effect’s capacity',
            )
        }
        const id = typeof ref === 'string' ? ref : effects.add(ref, [...prefix, ...path, 'effect'])
        for (let i = 0; i < count; i++)
          emit(
            {
              op: 'apply',
              effect: id,
              ...receiver(step.to),
              ...(step.onDenied && { onDenied: step.onDenied }),
            },
            path,
          )
        return
      }
      case 'damage':
      case 'change': {
        let id = generated.get(step)
        if (!id) {
          id = effects.hit(recipe.id + '.Impact.' + (generated.size + 1), step, [...prefix, ...path])
          generated.set(step, id)
        }
        return emit({ op: 'apply', effect: id, ...receiver(step.to) }, path)
      }
      case 'cooldown':
        if (cooldown)
          problem('DuplicateCooldown', [...prefix, ...path], 'A cast can commit its cooldown once')
        cooldown = effects.lock(recipe.id + '.Lock', step.seconds, step.tag ?? 'Cooldown.' + recipe.id, [
          ...prefix,
          ...path,
        ])
        return emit({ op: 'commit', key: 'Finish', parts: ['Cooldown'] }, path)
      case 'cue':
        return emit({ op: 'cue', tag: step.tag }, path)
    }
  }
  many(recipe.steps, ['steps'])
  if (recipe.onComplete) many(recipe.onComplete, ['onComplete'])
  const compensate = code.some((step) => step.op === 'wait' && step.refund !== undefined)
  const definition = cast(
    recipe.id,
    {
      ...(recipe.name && { displayName: recipe.name }),
      ...(recipe.whileCasting && { ownedTags: recipe.whileCasting }),
      ...(costs.length && { costs }),
      ...(cooldown && { cooldown }),
      ...(compensate && {
        compensation: {
          kind: 'CompensationPolicy',
          id: 'gas.restore-contributions',
          version: 1,
          parameters: {},
        },
      }),
    },
    ...code,
  )
  return { definition, instructions, compensate }
}
