import { sameData } from '../../declarations.js'
import type { SourcePath } from '../../result.js'
import { effect, scalar, type EffectSpec } from '../abilities/authoring.js'
import { query } from '../abilities/tags.js'
import { problem, type Contribution, type Effect, type Impact } from './model.js'

/** Damage is a spelling for a signed health contribution, not a privileged
 * runtime operation. Arbitrary attributes use the very same modifier. */
function modifier(value: Contribution) {
  if (value.kind === 'callerChange') {
    const { kind: _, attribute, ...caller } = value
    return {
      attribute,
      operation: 'Add' as const,
      magnitude: { kind: 'SetByCaller' as const, ...caller },
    }
  }
  const [attribute, delta] =
    value.kind === 'damage'
      ? (['Health', -value.amount] as const)
      : ([value.attribute, value.delta] as const)
  return { attribute, operation: 'Add' as const, magnitude: scalar(delta) }
}

function lower(recipe: Effect, path: SourcePath) {
  const unique = new Set<string>()
  const grantedTags: string[] = [],
    assetTags: string[] = [],
    blocked: string[] = [],
    executions: NonNullable<EffectSpec['executions']>[number][] = [],
    changes: Contribution[] = []
  let duration: number | undefined,
    permanent = false,
    period: number | undefined,
    cue: string | undefined,
    stacking: EffectSpec['stacking']
  for (const [i, part] of recipe.parts.entries()) {
    switch (part.kind) {
      case 'assetTag':
        assetTags.push(part.tag)
        continue
      case 'unlessTargetHas':
        blocked.push(...part.tags)
        continue
      case 'execute':
        executions.push({
          kind: 'ExecutionCalculation',
          id: part.id,
          version: 1,
          parameters: part.parameters,
        })
        continue
      case 'grantTag':
        grantedTags.push(part.tag)
        continue
      case 'change':
      case 'callerChange':
      case 'damage':
        changes.push(part)
        continue
    }
    if (unique.has(part.kind))
      problem('DuplicateClause', [...path, 'parts', i], 'Duplicate effect clause ' + part.kind)
    unique.add(part.kind)
    if (unique.has('permanent') && unique.has('duration'))
      problem('ConflictingDuration', [...path, 'parts', i], 'Choose either duration or permanent')
    switch (part.kind) {
      case 'permanent':
        permanent = true
        break
      case 'duration':
        duration = part.seconds
        break
      case 'cue':
        cue = part.tag
        break
      case 'every':
        period = part.seconds
        changes.push(...part.changes)
        break
      case 'stack':
        stacking = {
          grouping: part.by === 'source' ? 'BySource' : 'ByTarget',
          maxStacks: part.maximum,
          ...(part.overflow && { overflow: part.overflow }),
          ...(part.periodReset && { periodReset: part.periodReset }),
        }
        break
    }
  }
  if (!duration && !permanent && (period || stacking || grantedTags.length))
    problem(
      'MissingDuration',
      [...path, 'parts'],
      'A repeating, stacked or tag-granting effect needs a duration',
    )
  if ((duration || permanent) && !period && executions.length)
    problem('MissingPeriod', [...path, 'parts'], 'Executions need an instant or repeating effect')
  if (stacking?.periodReset && !period)
    problem('MissingPeriod', [...path, 'parts'], 'Resetting a period needs a repeating effect')
  if (
    period &&
    recipe.parts.some((p) => p.kind === 'damage' || p.kind === 'change' || p.kind === 'callerChange')
  )
    problem(
      'MixedTiming',
      [...path, 'parts'],
      'Put all periodic changes inside every or split the effects',
    )
  return effect(recipe.id, {
    ...(permanent && { durationType: 'Infinite' }),
    ...(duration && { duration }),
    ...(period && { period }),
    ...(cue && { cue }),
    ...(stacking && { stacking }),
    ...(grantedTags.length && { grantedTags }),
    ...(assetTags.length && { assetTags }),
    ...(blocked.length && { requirements: query({ op: 'None', tags: blocked }) }),
    ...(executions.length && { executions }),
    ...(changes.length && { modifiers: changes.map(modifier) }),
  })
}

export class Effects {
  readonly definitions = new Map<string, ReturnType<typeof effect>>()
  constructor(private readonly emit?: (definition: ReturnType<typeof effect>) => void) {}
  private register(definition: ReturnType<typeof effect>) {
    this.definitions.set(definition.id, definition)
    this.emit?.(definition)
  }
  private readonly explicit = new Map<string, Effect>()
  recipes() {
    return this.explicit.values()
  }
  private readonly stacks: { id: string; count: number; path: SourcePath }[] = []
  reference(ref: Effect | string, count: number, path: SourcePath, field = 'effect') {
    const id = typeof ref === 'string' ? ref : this.add(ref, [...path, field])
    if (count > 1) this.stacks.push({ id, count, path })
    return id
  }
  validate() {
    // A string can refer forward or name an external low-level definition.
    // The processor validates the latter once all libraries are linked.
    for (const { id, count, path } of this.stacks) {
      const effect = this.definitions.get(id)
      if (effect && count > (effect.data.stacking?.maxStacks ?? 1))
        problem(
          'InvalidStacks',
          [...path, 'stacks'],
          'The requested stack count exceeds this effect’s capacity',
        )
    }
  }
  private unique(id: string, path: SourcePath) {
    if (this.definitions.has(id)) problem('EffectConflict', path, 'Conflicting effect definition ' + id)
  }
  add(recipe: Effect, path: SourcePath) {
    if (recipe.origin?.from === recipe.id)
      problem('CircularOrigin', [...path, 'origin', 'from'], 'An effect cannot derive from itself')
    const original = this.explicit.get(recipe.id)
    if (original && sameData(original, recipe)) return recipe.id
    this.unique(recipe.id, [...path, 'id'])
    this.explicit.set(recipe.id, recipe)
    this.register(lower(recipe, path))
    return recipe.id
  }
  hit(id: string, action: Impact & { cue?: string }, path: SourcePath) {
    this.unique(id, path)
    this.register(effect(id, { modifiers: [modifier(action)], ...(action.cue && { cue: action.cue }) }))
    return id
  }
  lock(id: string, duration: number, tag: string, path: SourcePath) {
    this.unique(id, path)
    this.register(effect(id, { duration, grantedTags: [tag] }))
    return id
  }
}
