import { choice, fail, finite, synchronous } from './contracts.js'
import type { ResourceView, ResourcePlan, ResourceReceipt, ContributionDebit } from './resources.js'
import type { AttributeDefinition, EffectDefinition } from './definitions.js'
import type { AttributeSnapshot, ResolvedModifier } from './attributes.js'
import { tag, extensionId } from './tags.js'
import type { ExtensionReference } from './definitions.js'
export interface EventRoute {
  readonly receiverId?: number
  readonly sourceId?: number
  readonly targetId?: number
  readonly actionId?: string
  readonly executionId?: string
  readonly parentExecutionId?: string
}
export interface ExecutionReadContext {
  readonly combat?: import('./runtime.js').CombatContext
  readonly effectId: string
  readonly assetTags: readonly string[]
  readonly actionId: string
  readonly executionId: string
  readonly parentExecutionId?: string
  readonly originSourceId: number | null
  readonly snapshotAttributes: AttributeSnapshot
  readonly stacks: Readonly<Record<string, number>>
  readonly sourceStacks: Readonly<Record<string, number>>
  readonly attributes: AttributeSnapshot
  readonly tags: Readonly<Record<string, number>>
  readonly sourceTags: Readonly<Record<string, number>>
  random(): number
  readonly source?: AttributeSnapshot
  readonly sourceId: number | null
  readonly targetId: number
  readonly level: number
  readonly stackCount: number
  readonly period: number | null
  readonly setByCaller: Readonly<Record<string, number>>
}
export interface RuleContext extends ExecutionReadContext {
  readonly initialMeta: Readonly<Record<string, number>>
  readonly resultTags: readonly string[]
  readonly meta: Readonly<Record<string, number>>
  readonly parameters: Readonly<Record<string, unknown>>
}
export interface ExecutionOutput {
  modify(attribute: string, amount: number, operation?: ResolvedModifier['operation']): void
  resultTag(tag: string): void
  queueEvent(tag: string, payload?: unknown, route?: EventRoute): void
  reject(code: string): never
}
export interface FinalExecutionContext {
  readonly attributes: AttributeSnapshot
  readonly meta: Readonly<Record<string, number>>
  readonly resultTags: readonly string[]
}
export interface RuleOutput {
  resources(): ResourceView
  spend(plan: ResourcePlan): ResourceReceipt
  report(value: Readonly<Record<string, unknown>>): void
  afterExecution(callback: (context: FinalExecutionContext) => void): void
  modifyBase(attribute: string, delta: number): void
  setMeta(attribute: string, value: number): void
  resultTag(tag: string): void
  queueEvent(tag: string, payload?: unknown, route?: EventRoute): void
  reject(code: string): never
}
export interface SourceDependencies {
  dependencies?(parameters: Readonly<Record<string, unknown>>): SourceDependencies
  readonly sourceAttributes?: readonly string[]
  readonly sourceTags?: readonly string[]
  readonly sourceStacks?: readonly string[]
}
export interface ExecutionRegistration extends SourceDependencies {
  outputs?(parameters: Readonly<Record<string, unknown>>): readonly string[]
  validateApplication?(
    parameters: Readonly<Record<string, unknown>>,
    definition: EffectDefinition,
    attributes: readonly AttributeDefinition[],
  ): void
  readonly readSource?: 'Snapshot' | 'AtExecution'
  readonly sourceAttributes?: readonly string[]
  validate(parameters: Readonly<Record<string, unknown>>): void
  execute(
    context: ExecutionReadContext & {
      readonly parameters: Readonly<Record<string, unknown>>
    },
    output: ExecutionOutput,
  ): void
}
export interface RuleClaims {
  readonly consumesMeta?: readonly string[]
  readonly transformsMeta?: readonly string[]
  readonly ownsAttributes?: readonly string[]
}
export interface RuleRegistration extends SourceDependencies {
  validateAttributes?(
    parameters: Readonly<Record<string, unknown>>,
    attributes: readonly AttributeDefinition[],
  ): void
  claims?(parameters: Readonly<Record<string, unknown>>): RuleClaims
  readonly readSource?: 'Snapshot' | 'AtExecution'
  readonly sourceAttributes?: readonly string[]
  readonly order?: number
  readonly after?: readonly string[]
  validate(parameters: Readonly<Record<string, unknown>>): void
  execute(context: RuleContext, output: RuleOutput): void
}
export interface RequirementContext {
  readonly stacks: Readonly<Record<string, number>>
  readonly targetStacks?: Readonly<Record<string, number>>
  readonly ownerId: number
  readonly targetId?: number
  readonly attributes: AttributeSnapshot
  readonly targetAttributes?: AttributeSnapshot
  readonly tags: Readonly<Record<string, number>>
  readonly targetTags?: Readonly<Record<string, number>>
  readonly abilityId: string
  readonly level: number
  readonly reason: string
  readonly parameters: Readonly<Record<string, unknown>>
}
export interface RequirementRegistration {
  readonly requiresTarget?: boolean
  validate(parameters: Readonly<Record<string, unknown>>): void
  evaluate(context: RequirementContext): boolean
}
export interface MagnitudeContext {
  readonly attributes: AttributeSnapshot
  readonly source?: AttributeSnapshot
  readonly tags: Readonly<Record<string, number>>
  readonly sourceTags: Readonly<Record<string, number>>
  readonly stacks: Readonly<Record<string, number>>
  readonly sourceStacks: Readonly<Record<string, number>>
  readonly level: number
  readonly setByCaller: Readonly<Record<string, number>>
  readonly parameters: Readonly<Record<string, unknown>>
}
export interface MagnitudeRegistration extends SourceDependencies {
  capture?(parameters: Readonly<Record<string, unknown>>): 'Snapshot' | 'AtExecution'
  validate(parameters: Readonly<Record<string, unknown>>): void
  calculate(context: MagnitudeContext): number
}
export interface StackKeyRegistration extends SourceDependencies {
  validate(parameters: Readonly<Record<string, unknown>>): void
  calculate(context: MagnitudeContext): string
}
export interface CompensationContext {
  readonly remainingContributions: readonly ContributionDebit[]
  readonly resources: ResourceView
  readonly receipt: import('./runtime.js').CommitReceipt
  readonly remainingBase: Readonly<Record<string, number>>
  readonly cooldownAvailable: boolean
  readonly attributes: AttributeSnapshot
  readonly parameters: Readonly<Record<string, unknown>>
}
export interface CompensationPlan {
  readonly contributions?: readonly ContributionDebit[]
  readonly base?: Readonly<Record<string, number>>
  readonly removeCooldown?: boolean
}
export interface CompensationRegistration {
  validate(parameters: Readonly<Record<string, unknown>>): void
  plan(context: CompensationContext): CompensationPlan
}
export interface ResourceSpendContext {
  readonly ability: import('./contracts.js').Handle<'Ability'>
  readonly ownerId: number
  readonly targetId?: number
  readonly targetAttributes?: AttributeSnapshot
  readonly combat?: import('./runtime.js').CombatContext
  readonly setByCaller: Readonly<Record<string, number>>
  readonly resources: ResourceView
  readonly attributes: AttributeSnapshot
  readonly requested: Readonly<Record<string, number>>
  readonly level: number
  readonly parameters: Readonly<Record<string, unknown>>
}
export interface ResourceSpendRegistration {
  validate(parameters: Readonly<Record<string, unknown>>): void
  plan(context: ResourceSpendContext): Readonly<Record<string, number>> | ResourcePlan
}
export interface CalculationExtensions {
  readonly spending?: Readonly<Record<string, ResourceSpendRegistration>>
  readonly compensations?: Readonly<Record<string, CompensationRegistration>>
  readonly magnitudes?: Readonly<Record<string, MagnitudeRegistration>>
  readonly stackKeys?: Readonly<Record<string, StackKeyRegistration>>
  readonly requirements?: Readonly<Record<string, RequirementRegistration>>
  readonly executions?: Readonly<Record<string, ExecutionRegistration>>
  readonly rules?: Readonly<Record<string, RuleRegistration>>
}
/** Registration configuration is copied; callback code is shared, never per-unit state. */
export class Calculations {
  readonly spending: Readonly<Record<string, ResourceSpendRegistration>>
  readonly compensations: Readonly<Record<string, CompensationRegistration>>
  readonly magnitudes: Readonly<Record<string, MagnitudeRegistration>>
  readonly stackKeys: Readonly<Record<string, StackKeyRegistration>>
  readonly requirements: Readonly<Record<string, RequirementRegistration>>
  readonly executions: Readonly<Record<string, ExecutionRegistration>>
  readonly rules: Readonly<Record<string, RuleRegistration>>
  constructor(input: CalculationExtensions = {}) {
    for (const group of Object.values(input)) for (const id of Object.keys(group ?? {})) extensionId(id)
    this.spending = Object.freeze(
      Object.fromEntries(
        Object.entries(input.spending ?? {}).map(([id, r]) => [
          id,
          Object.freeze({
            validate: synchronous(r.validate),
            plan: synchronous(r.plan),
          }),
        ]),
      ),
    )
    for (const r of Object.values(this.spending))
      if (typeof r.validate !== 'function' || typeof r.plan !== 'function') fail('InvalidExtension')
    this.compensations = Object.freeze(
      Object.fromEntries(
        Object.entries(input.compensations ?? {}).map(([id, r]) => [
          id,
          Object.freeze({
            validate: synchronous(r.validate),
            plan: synchronous(r.plan),
          }),
        ]),
      ),
    )
    for (const r of Object.values(this.compensations))
      if (typeof r.validate !== 'function' || typeof r.plan !== 'function') fail('InvalidExtension')
    const dependencies = (r: SourceDependencies) => ({
      dependencies: r.dependencies ? synchronous(r.dependencies) : undefined,
      sourceAttributes: Object.freeze([...(r.sourceAttributes ?? [])].map(tag)),
      sourceTags: Object.freeze([...(r.sourceTags ?? [])].map(tag)),
      sourceStacks: Object.freeze([...(r.sourceStacks ?? [])].map(tag)),
    })
    this.magnitudes = Object.freeze(
      Object.fromEntries(
        Object.entries(input.magnitudes ?? {}).map(([id, r]) => [
          id,
          Object.freeze({
            validate: synchronous(r.validate),
            calculate: synchronous(r.calculate),
            capture: r.capture ? synchronous(r.capture) : undefined,
            ...dependencies(r),
          }),
        ]),
      ),
    )
    this.stackKeys = Object.freeze(
      Object.fromEntries(
        Object.entries(input.stackKeys ?? {}).map(([id, r]) => [
          id,
          Object.freeze({
            validate: synchronous(r.validate),
            calculate: synchronous(r.calculate),
            ...dependencies(r),
          }),
        ]),
      ),
    )
    for (const r of [...Object.values(this.magnitudes), ...Object.values(this.stackKeys)])
      if (typeof r.validate !== 'function' || typeof r.calculate !== 'function') fail('InvalidExtension')
    this.requirements = Object.freeze(
      Object.fromEntries(
        Object.entries(input.requirements ?? {}).map(([id, r]) => [
          id,
          Object.freeze({
            validate: synchronous(r.validate),
            evaluate: synchronous(r.evaluate),
            requiresTarget: r.requiresTarget ?? false,
          }),
        ]),
      ),
    )
    for (const r of Object.values(this.requirements))
      if (
        typeof r.validate !== 'function' ||
        typeof r.evaluate !== 'function' ||
        typeof r.requiresTarget !== 'boolean'
      )
        fail('InvalidExtension')
    this.executions = Object.freeze(
      Object.fromEntries(
        Object.entries(input.executions ?? {}).map(([id, r]) => [
          id,
          Object.freeze({
            validate: synchronous(r.validate),
            execute: synchronous(r.execute),
            validateApplication: r.validateApplication ? synchronous(r.validateApplication) : undefined,
            outputs: r.outputs ? synchronous(r.outputs) : undefined,
            readSource: choice(r.readSource ?? 'Snapshot', ['Snapshot', 'AtExecution']),
            ...dependencies(r),
          }),
        ]),
      ),
    )
    this.rules = Object.freeze(
      Object.fromEntries(
        Object.entries(input.rules ?? {}).map(([id, r]) => [
          id,
          Object.freeze({
            validate: synchronous(r.validate),
            execute: synchronous(r.execute),
            validateAttributes: r.validateAttributes ? synchronous(r.validateAttributes) : undefined,
            claims: r.claims ? synchronous(r.claims) : undefined,
            readSource: choice(r.readSource ?? 'Snapshot', ['Snapshot', 'AtExecution']),
            ...dependencies(r),
            order: finite(r.order ?? 0),
            after: Object.freeze([...(r.after ?? [])]),
          }),
        ]),
      ),
    )
    for (const r of [...Object.values(this.rules), ...Object.values(this.executions)])
      if (typeof r.validate !== 'function' || typeof r.execute !== 'function') fail('InvalidExtension')
  }
  dependenciesOf(
    registration: SourceDependencies,
    parameters: Readonly<Record<string, unknown>>,
  ): SourceDependencies {
    const dynamic = registration.dependencies?.(parameters) ?? {}
    return {
      sourceAttributes: [
        ...(registration.sourceAttributes ?? []),
        ...(dynamic.sourceAttributes ?? []),
      ].map(tag),
      sourceTags: [...(registration.sourceTags ?? []), ...(dynamic.sourceTags ?? [])].map(tag),
      sourceStacks: [...(registration.sourceStacks ?? []), ...(dynamic.sourceStacks ?? [])].map(tag),
    }
  }
  captureMode(ref: ExtensionReference): 'Snapshot' | 'AtExecution' {
    if (!Object.hasOwn(this.magnitudes, ref.id)) fail('UnknownExtension', ref.id)
    return choice(this.magnitudes[ref.id]!.capture?.(ref.parameters) ?? 'Snapshot', [
      'Snapshot',
      'AtExecution',
    ])
  }
  validate(ref: ExtensionReference) {
    if (ref.kind === 'ResourceSpendPolicy') {
      if (!Object.hasOwn(this.spending, ref.id)) fail('UnknownExtension', ref.id)
      this.spending[ref.id]!.validate(ref.parameters)
      return
    }
    if (ref.kind === 'CompensationPolicy') {
      if (!Object.hasOwn(this.compensations, ref.id)) fail('UnknownExtension', ref.id)
      this.compensations[ref.id]!.validate(ref.parameters)
      return
    }
    if (ref.kind === 'MagnitudeCalculation' || ref.kind === 'StackKey') {
      const registry = ref.kind === 'MagnitudeCalculation' ? this.magnitudes : this.stackKeys
      if (!Object.hasOwn(registry, ref.id)) fail('UnknownExtension', ref.id)
      registry[ref.id]!.validate(ref.parameters)
      return
    }
    if (ref.kind === 'Requirement') {
      if (!Object.hasOwn(this.requirements, ref.id)) fail('UnknownExtension', ref.id)
      this.requirements[ref.id]!.validate(ref.parameters)
      return
    }
    const registry = ref.kind === 'AttributeRule' ? this.rules : this.executions
    if (!Object.hasOwn(registry, ref.id)) fail('UnknownExtension', ref.id)
    const r = registry[ref.id]!
    r.validate(ref.parameters)
  }
  ordered(refs: readonly ExtensionReference[]): readonly ExtensionReference[] {
    const key = (value: unknown): string =>
      JSON.stringify(value, (_key, v) =>
        v && typeof v === 'object' && !Array.isArray(v)
          ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
          : v,
      )
    const configured = new Set<string>()
    for (const r of refs) {
      const k = r.id + ':' + key(r.parameters)
      if (configured.has(k)) fail('DuplicateAttributeRule', r.id)
      configured.add(k)
    }
    const claims = refs.map((ref) => this.rules[ref.id]!.claims?.(ref.parameters) ?? {}),
      owners = new Map<string, number>()
    for (const [index, c] of claims.entries())
      for (const [category, values] of [
        ['consume', c.consumesMeta],
        ['transform', c.transformsMeta],
        ['attribute', c.ownsAttributes],
      ] as const)
        for (const name of values ?? []) {
          tag(name)
          const k = category + ':' + name
          if (owners.has(k)) fail('DuplicateRuleOwnership', name)
          owners.set(k, index)
        }
    const result: ExtensionReference[] = [],
      visiting = new Set<number>(),
      done = new Set<number>()
    const visit = (index: number) => {
      if (done.has(index)) return
      if (visiting.has(index)) fail('RuleCycle', refs[index]!.id)
      visiting.add(index)
      const ref = refs[index]!,
        r = this.rules[ref.id]
      if (!r) fail('UnknownExtension', ref.id)
      for (const id of r.after ?? []) {
        const dependencies = refs.flatMap((ref, i) => (ref.id === id ? [i] : []))
        if (!dependencies.length) fail('MissingRuleDependency', id)
        dependencies.forEach(visit)
      }
      for (const id of claims[index]!.consumesMeta ?? []) {
        const dependency = owners.get('transform:' + id)
        if (dependency !== undefined) visit(dependency)
      }
      visiting.delete(index)
      done.add(index)
      result.push(ref)
    }
    refs
      .map((_r, i) => i)
      .sort((a, b) => (this.rules[refs[a]!.id]?.order ?? 0) - (this.rules[refs[b]!.id]?.order ?? 0))
      .forEach(visit)
    return result
  }
}
