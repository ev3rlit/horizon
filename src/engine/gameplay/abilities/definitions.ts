import {
  array,
  boundary,
  choice,
  fail,
  CommandError,
  finite,
  freeze,
  integer,
  keys,
  record,
  type Result,
} from './contracts.js'
import { query, tag, extensionId, TagDictionary, type TagQuery } from './tags.js'
export const operations = [
  'Add',
  'Multiply',
  'MultiplyAdditive',
  'DivideAdditive',
  'AddFinal',
  'Override',
] as const
export type Operation = (typeof operations)[number]
interface Scale {
  readonly levelScale?: readonly number[]
  /** Curve definition ID; mutually exclusive with levelScale. */
  readonly curve?: string
  readonly minimum?: number
  readonly maximum?: number
}
export type Magnitude = Scale &
  (
    | { readonly kind: 'Scalar'; readonly value: number }
    | { readonly kind: 'Custom'; readonly extension: ExtensionReference }
    | {
        readonly kind: 'SetByCaller'
        readonly tag: string
        readonly defaultValue?: number
      }
    | {
        readonly kind: 'Attribute'
        readonly attribute: string
        readonly from: 'Source' | 'Target'
        readonly value: 'Current' | 'Base' | 'Bonus' | 'Maximum' | 'Missing'
        readonly coefficient: number
        readonly preAdd: number
        readonly postAdd: number
      }
  )
export interface Modifier {
  readonly capture?: 'Live'
  readonly attribute: string
  readonly operation: Operation
  readonly magnitude: Magnitude
  readonly source: TagQuery
  readonly target: TagQuery
}
export interface ExtensionReference {
  readonly kind:
    | 'ExecutionCalculation'
    | 'AttributeRule'
    | 'Requirement'
    | 'MagnitudeCalculation'
    | 'StackKey'
    | 'CompensationPolicy'
    | 'ResourceSpendPolicy'
  readonly id: string
  readonly version: 1
  readonly parameters: Readonly<Record<string, unknown>>
}
export interface Threshold {
  readonly tag: string
  readonly comparison: 'AtOrBelow' | 'AtOrAbove'
  readonly value: number
  readonly mode: 'Value' | 'RatioOfMaximum'
}
export interface Stacking {
  readonly scaleModifiers: boolean
  readonly overflowEffect?: string
  readonly clearOnOverflow: boolean
  readonly key?: ExtensionReference
  readonly grouping: 'None' | 'BySource' | 'ByTarget'
  readonly maxStacks: number
  readonly durationRefresh: 'OnApplication' | 'Never'
  readonly periodReset: 'OnApplication' | 'Never'
  readonly expiration: 'ClearAll' | 'RemoveOneAndRefresh' | 'RefreshDuration'
  readonly overflow: 'Deny' | 'Refresh'
  readonly context: 'KeepFirst' | 'UseLatest'
}
export interface AbilityGrant {
  readonly inputTag?: string
  readonly definition: string
  readonly level: number
  readonly removal: 'CancelImmediately' | 'RemoveOnEnd'
}
export interface EffectGrant {
  readonly definition: string
  readonly level: number
  readonly setByCaller: Readonly<Record<string, number>>
}
export interface SetData {
  readonly attributes: readonly string[]
  readonly tags: readonly string[]
  readonly abilities: readonly AbilityGrant[]
  readonly effects: readonly EffectGrant[]
}
export interface AttributeDefinition {
  readonly kind: 'Normal' | 'Meta'
  readonly rules: readonly ExtensionReference[]
  readonly thresholds: readonly Threshold[]
  readonly id: string
  readonly base: number
  readonly min?: number
  readonly max?: number
  readonly maximumAttribute?: string
  readonly maximumChange: 'KeepValue' | 'KeepRatio'
}
export interface EffectData {
  readonly followUps: readonly {
    when: 'Applied' | 'Expired' | 'Removed' | 'Ended'
    effect: string
  }[]
  readonly applicationChance: number
  readonly blockAbilities: TagQuery
  readonly resumePeriod: 'KeepPhase' | 'Restart' | 'ExecuteAndRestart'
  readonly stacking: Stacking
  readonly ongoing: TagQuery
  readonly immunity: TagQuery
  readonly removeEffectsQuery: TagQuery
  readonly cue?: string
  readonly executions: readonly ExtensionReference[]
  readonly grantedAbilities: readonly AbilityGrant[]
  readonly durationType: 'Instant' | 'Duration' | 'Infinite'
  readonly duration?: Magnitude
  readonly period?: Magnitude
  readonly executeOnApplication: boolean
  readonly modifiers: readonly Modifier[]
  readonly grantedTags: readonly string[]
  readonly assetTags: readonly string[]
  readonly requirements: TagQuery
}
export type AbilityTrigger =
  | { readonly kind: 'OnGranted' }
  | {
      readonly kind:
        'GameplayEvent' | 'OwnedTagAdded' | 'OwnedTagPresent' | 'InputTriggered' | 'WhileInputActive'
      readonly tag: string
    }
export type ActivationGroup = 'Independent' | 'ExclusiveReplaceable' | 'ExclusiveBlocking'
export interface AbilityData {
  readonly spendPolicy?: ExtensionReference
  readonly compensation?: ExtensionReference
  readonly group: ActivationGroup
  readonly assetTags: readonly string[]
  readonly cancelQuery: TagQuery
  readonly blockQuery: TagQuery
  readonly canCancel: boolean | ExtensionReference
  readonly customRequirements: readonly ExtensionReference[]
  readonly implementation: string
  readonly parameters: Readonly<Record<string, unknown>>
  readonly costs: readonly {
    readonly attribute: string
    readonly amount: number
  }[]
  readonly cooldown?: string
  readonly requirements: TagQuery
  readonly targetRequirements: TagQuery
  readonly requiresTarget: boolean
  readonly ownedTags: readonly string[]
  readonly concurrency: 'RejectWhileActive' | 'Parallel' | 'Restart'
  readonly triggers: readonly AbilityTrigger[]
}
export interface CurveData {
  readonly interpolation: 'Linear' | 'Constant'
  readonly keys: readonly { readonly level: number; readonly value: number }[]
}
/** Levels outside the key range use the nearest end key. */
export function curveValue(curve: CurveData, level: number): number {
  const keys = curve.keys
  if (level <= keys[0]!.level) return keys[0]!.value
  const last = keys[keys.length - 1]!
  if (level >= last.level) return last.value
  let i = 1
  while (keys[i]!.level < level) i++
  const hi = keys[i]!,
    lo = keys[i - 1]!
  if (hi.level === level || curve.interpolation === 'Constant')
    return hi.level === level ? hi.value : lo.value
  return finite(
    lo.value + finite(finite(hi.value - lo.value) * finite((level - lo.level) / (hi.level - lo.level))),
  )
}
export type Definition =
  | {
      readonly schemaVersion: 1
      readonly kind: 'TagDictionary'
      readonly id: string
      readonly data: { readonly tags: readonly string[] }
    }
  | {
      readonly schemaVersion: 1
      readonly kind: 'Curve'
      readonly id: string
      readonly data: CurveData
    }
  | {
      readonly schemaVersion: 1
      readonly kind: 'AbilitySet'
      readonly id: string
      readonly data: SetData
    }
  | {
      readonly schemaVersion: 1
      readonly kind: 'Effect'
      readonly id: string
      readonly data: EffectData
    }
  | {
      readonly schemaVersion: 1
      readonly kind: 'AttributeSet'
      readonly id: string
      readonly data: { readonly attributes: readonly AttributeDefinition[] }
    }
  | {
      readonly schemaVersion: 1
      readonly kind: 'Ability'
      readonly id: string
      readonly data: AbilityData
    }
export type EffectDefinition = Extract<Definition, { kind: 'Effect' }>
export type SetDefinition = Extract<Definition, { kind: 'AbilitySet' }>
export type AbilityDefinition = Extract<Definition, { kind: 'Ability' }>
function optionalNumber(value: unknown) {
  return value === undefined ? undefined : finite(value)
}
function bool(value: unknown, fallback = false) {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') fail('InvalidBoolean')
  return value
}
export function magnitude(input: unknown): Magnitude {
  const d = record(input)
  const kind = choice(d.kind, ['Scalar', 'SetByCaller', 'Attribute', 'Custom'])

  const common = ['kind', 'levelScale', 'curve', 'minimum', 'maximum']
  keys(d, [
    ...common,
    ...(kind === 'Custom'
      ? ['extension']
      : kind === 'Scalar'
        ? ['value']
        : kind === 'SetByCaller'
          ? ['tag', 'defaultValue']
          : ['attribute', 'from', 'value', 'coefficient', 'preAdd', 'postAdd']),
  ])
  const levelScale = d.levelScale === undefined ? undefined : array(d.levelScale).map((v) => finite(v))
  if (levelScale?.length === 0) fail('EmptyLevelScale')
  if (levelScale && d.curve !== undefined) fail('ConflictingLevelScale')
  const curve = d.curve === undefined ? undefined : tag(d.curve)
  const minimum = optionalNumber(d.minimum),
    maximum = optionalNumber(d.maximum)
  if (minimum !== undefined && maximum !== undefined && minimum > maximum) fail('InvalidRange')
  const scale = { levelScale, curve, minimum, maximum }
  if (kind === 'Custom')
    return freeze({
      ...scale,
      kind,
      extension: extension(d.extension, 'MagnitudeCalculation'),
    })
  if (kind === 'Scalar') return freeze({ ...scale, kind, value: finite(d.value) })
  if (kind === 'SetByCaller')
    return freeze({
      ...scale,
      kind,
      tag: tag(d.tag),
      defaultValue: optionalNumber(d.defaultValue),
    })
  return freeze({
    ...scale,
    kind,
    attribute: tag(d.attribute),
    from: choice(d.from, ['Source', 'Target']),
    value: choice(d.value ?? 'Current', ['Current', 'Base', 'Bonus', 'Maximum', 'Missing']),
    coefficient: finite(d.coefficient ?? 1),
    preAdd: finite(d.preAdd ?? 0),
    postAdd: finite(d.postAdd ?? 0),
  })
}
export function attribute(input: unknown): AttributeDefinition {
  const d = record(input)

  keys(d, [
    'id',
    'kind',
    'base',
    'min',
    'max',
    'maximumAttribute',
    'maximumChange',
    'rules',
    'thresholds',
  ])
  const kind = choice(d.kind ?? 'Normal', ['Normal', 'Meta'])
  if (
    kind === 'Meta' &&
    ['base', 'min', 'max', 'maximumAttribute', 'maximumChange', 'thresholds'].some(
      (k) => d[k] !== undefined,
    )
  )
    fail('InvalidMetaField')
  const min = optionalNumber(d.min),
    max = optionalNumber(d.max)
  if (min !== undefined && max !== undefined && min > max) fail('InvalidRange')
  return freeze({
    id: tag(d.id),
    kind,
    base: kind === 'Meta' ? 0 : finite(d.base),
    rules: array(d.rules ?? []).map((v) => extension(v, 'AttributeRule')),
    thresholds: array(d.thresholds ?? []).map((v) => {
      const t = record(v)
      keys(t, ['tag', 'comparison', 'value', 'mode'])
      return {
        tag: tag(t.tag),
        comparison: choice(t.comparison, ['AtOrBelow', 'AtOrAbove']),
        value: finite(t.value),
        mode: choice(t.mode ?? 'Value', ['Value', 'RatioOfMaximum']),
      }
    }),
    min,
    max,
    maximumAttribute: d.maximumAttribute === undefined ? undefined : tag(d.maximumAttribute),
    maximumChange: choice(d.maximumChange ?? 'KeepValue', ['KeepValue', 'KeepRatio']),
  })
}
export function validateParameters(value: unknown, depth = 0): void {
  if (depth > 64) fail('ParameterDepthExceeded')
  if (typeof value === 'number') {
    finite(value)
    return
  }
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return
  if (Array.isArray(value)) {
    for (const v of value) validateParameters(v, depth + 1)
    return
  }
  for (const v of Object.values(record(value))) validateParameters(v, depth + 1)
}
export function extension(input: unknown, kind: ExtensionReference['kind']): ExtensionReference {
  const d = record(input)
  keys(d, ['kind', 'id', 'version', 'parameters'])
  if (d.kind !== kind || d.version !== 1) fail('UnknownExtension')
  const parameters = record(d.parameters ?? {})
  validateParameters(parameters)
  return { kind, id: extensionId(d.id), version: 1, parameters }
}
function grant(input: unknown): AbilityGrant {
  const d = record(input)
  keys(d, ['definition', 'level', 'removal', 'inputTag'])
  return {
    definition: tag(d.definition),
    inputTag: d.inputTag === undefined ? undefined : tag(d.inputTag),
    level: integer(d.level ?? 1, 1),
    removal: choice(d.removal ?? 'CancelImmediately', ['CancelImmediately', 'RemoveOnEnd']),
  }
}
function stacking(input: unknown, duration: string): Stacking {
  const d = record(input ?? { grouping: 'None' })
  keys(d, [
    'grouping',
    'key',
    'maxStacks',
    'scaleModifiers',
    'overflowEffect',
    'clearOnOverflow',
    'durationRefresh',
    'periodReset',
    'expiration',
    'overflow',
    'context',
  ])
  const grouping = choice(d.grouping ?? 'None', ['None', 'BySource', 'ByTarget'])
  if (grouping === 'None' && Object.keys(d).some((k) => k !== 'grouping')) fail('InvalidStackPolicy')
  if (duration === 'Infinite' && ['durationRefresh', 'expiration'].some((k) => d[k] !== undefined))
    fail('InvalidStackPolicy')
  return {
    grouping,
    scaleModifiers: bool(d.scaleModifiers, true),
    clearOnOverflow: bool(d.clearOnOverflow),
    overflowEffect: d.overflowEffect === undefined ? undefined : tag(d.overflowEffect),
    key: d.key === undefined ? undefined : extension(d.key, 'StackKey'),
    maxStacks: integer(d.maxStacks ?? 1, 1),
    durationRefresh: choice(d.durationRefresh ?? 'OnApplication', ['OnApplication', 'Never']),
    periodReset: choice(d.periodReset ?? 'Never', ['OnApplication', 'Never']),
    expiration: choice(d.expiration ?? 'ClearAll', [
      'ClearAll',
      'RemoveOneAndRefresh',
      'RefreshDuration',
    ]),
    overflow: choice(d.overflow ?? 'Deny', ['Deny', 'Refresh']),
    context: choice(d.context ?? 'KeepFirst', ['KeepFirst', 'UseLatest']),
  }
}
export function parseModifier(v: unknown): Modifier {
  const m = record(v)
  keys(m, ['attribute', 'operation', 'magnitude', 'source', 'target', 'capture'])
  const operation = choice(m.operation, operations),
    mag = magnitude(m.magnitude)
  const capture = m.capture === undefined ? undefined : choice(m.capture, ['Live'] as const)
  if (capture && (mag.kind !== 'Attribute' || mag.from !== 'Source')) fail('InvalidLiveCapture')
  if (operation === 'Multiply' && mag.kind === 'Scalar' && mag.value < 0) fail('InvalidMultiplier')
  return {
    attribute: tag(m.attribute),
    capture,
    operation,
    magnitude: mag,
    source: query(m.source),
    target: query(m.target),
  }
}

function prepare(input: unknown): Definition {
  const d = record(input)
  keys(d, ['schemaVersion', 'kind', 'id', 'data'])
  if (d.schemaVersion !== 1) fail('UnsupportedSchemaVersion')
  const kind = choice(d.kind, [
    'Effect',
    'AttributeSet',
    'Ability',
    'AbilitySet',
    'TagDictionary',
    'Curve',
  ])
  const id = tag(d.id),
    data = record(d.data)
  if (kind === 'TagDictionary') {
    keys(data, ['tags'])
    const tags = array(data.tags).map(tag)
    if (!tags.length) fail('EmptyTagDictionary')
    if (new Set(tags).size !== tags.length) fail('DuplicateTag')
    return freeze({ schemaVersion: 1, kind, id, data: { tags } })
  }
  if (kind === 'Curve') {
    keys(data, ['interpolation', 'keys'])
    const points = array(data.keys).map((v) => {
      const k = record(v)
      keys(k, ['level', 'value'])
      return { level: integer(k.level, 1), value: finite(k.value) }
    })
    if (!points.length) fail('EmptyCurve')
    if (points.some((k, i) => i > 0 && k.level <= points[i - 1]!.level)) fail('InvalidCurveKeys')
    return freeze({
      schemaVersion: 1,
      kind,
      id,
      data: {
        interpolation: choice(data.interpolation ?? 'Linear', ['Linear', 'Constant']),
        keys: points,
      },
    })
  }
  if (kind === 'AbilitySet') {
    keys(data, ['attributes', 'tags', 'abilities', 'effects'])
    const result: SetData = {
      attributes: array(data.attributes ?? []).map(tag),
      tags: array(data.tags ?? []).map(tag),
      abilities: array(data.abilities ?? []).map(grant),
      effects: array(data.effects ?? []).map((v) => {
        const e = record(v)
        keys(e, ['definition', 'level', 'setByCaller'])
        const caller = record(e.setByCaller ?? {})
        return {
          definition: tag(e.definition),
          level: integer(e.level ?? 1, 1),
          setByCaller: Object.fromEntries(Object.entries(caller).map(([k, v]) => [tag(k), finite(v)])),
        }
      }),
    }
    if (![result.attributes, result.tags, result.abilities, result.effects].some((a) => a.length))
      fail('EmptyAbilitySet')
    return freeze({ schemaVersion: 1, kind, id, data: result })
  }
  if (kind === 'AttributeSet') {
    keys(data, ['attributes'])
    const attributes = array(data.attributes).map(attribute)
    if (new Set(attributes.map((a) => a.id)).size !== attributes.length) fail('DuplicateAttribute')
    return freeze({ schemaVersion: 1, kind, id, data: { attributes } })
  }
  if (kind === 'Effect') {
    keys(data, [
      'durationType',
      'duration',
      'period',
      'executeOnApplication',
      'modifiers',
      'grantedTags',
      'followUps',
      'applicationChance',
      'blockAbilities',
      'resumePeriod',
      'assetTags',
      'requirements',
      'stacking',
      'ongoing',
      'immunity',
      'removeEffectsQuery',
      'cue',
      'executions',
      'grantedAbilities',
    ])
    const durationType = choice(data.durationType, ['Instant', 'Duration', 'Infinite'])
    if (durationType === 'Duration' && data.duration === undefined) fail('MissingDuration')
    if (durationType !== 'Duration' && data.duration !== undefined) fail('InvalidDuration')
    if (
      durationType === 'Instant' &&
      [
        'period',
        'executeOnApplication',
        'grantedTags',
        'stacking',
        'ongoing',
        'immunity',
        'grantedAbilities',
      ].some((k) => data[k] !== undefined)
    )
      fail('InvalidInstantField')
    if (data.executeOnApplication !== undefined && data.period === undefined) fail('InvalidPeriod')
    const duration = data.duration === undefined ? undefined : magnitude(data.duration),
      period = data.period === undefined ? undefined : magnitude(data.period)
    for (const timing of [duration, period])
      if (timing?.kind === 'Scalar' && timing.value <= 0) fail('InvalidTiming')
    const modifiers = array(data.modifiers ?? []).map(parseModifier)
    if (modifiers.some((m) => m.capture) && (durationType === 'Instant' || period))
      fail('InvalidLiveCapture')
    const applicationChance = finite(data.applicationChance ?? 1)
    if (applicationChance < 0 || applicationChance > 1) fail('InvalidProbability')
    if (data.resumePeriod !== undefined && !period) fail('InvalidPeriod')
    if (durationType === 'Instant' && data.blockAbilities !== undefined) fail('InvalidInstantField')
    const followUps = array(data.followUps ?? []).map((v) => {
      const row = record(v)
      keys(row, ['when', 'effect'])
      const when = choice(row.when, ['Applied', 'Expired', 'Removed', 'Ended'] as const)
      if (durationType === 'Instant' && when !== 'Applied') fail('InvalidInstantField')
      return { when, effect: tag(row.effect) }
    })
    return freeze({
      schemaVersion: 1,
      kind,
      id,
      data: {
        applicationChance,
        followUps,
        blockAbilities: query(data.blockAbilities ?? { op: 'Any' }),
        resumePeriod: choice(data.resumePeriod ?? 'KeepPhase', [
          'KeepPhase',
          'Restart',
          'ExecuteAndRestart',
        ]),
        stacking: stacking(data.stacking, durationType),
        ongoing: query(data.ongoing),
        immunity: query(data.immunity ?? { op: 'Any' }),
        removeEffectsQuery: query(data.removeEffectsQuery ?? { op: 'Any' }),
        cue: data.cue === undefined ? undefined : tag(data.cue),
        executions: array(data.executions ?? []).map((v) => extension(v, 'ExecutionCalculation')),
        grantedAbilities: array(data.grantedAbilities ?? []).map(grant),
        durationType,
        duration,
        period,
        executeOnApplication: bool(data.executeOnApplication),
        modifiers,
        grantedTags: array(data.grantedTags ?? []).map(tag),
        assetTags: array(data.assetTags ?? []).map(tag),
        requirements: query(data.requirements),
      },
    })
  }

  keys(data, [
    'implementation',
    'costs',
    'cooldown',
    'requirements',
    'targetRequirements',
    'requiresTarget',
    'ownedTags',
    'concurrency',
    'triggers',
    'group',
    'assetTags',
    'cancelQuery',
    'blockQuery',
    'canCancel',
    'customRequirements',
    'compensation',
    'spendPolicy',
  ])
  const ref = record(data.implementation)
  keys(ref, ['kind', 'id', 'version', 'parameters'])
  if (ref.kind !== 'Ability' || ref.version !== 1) fail('UnknownExtension')
  const parameters = record(ref.parameters ?? {})
  validateParameters(parameters)
  const costs = array(data.costs ?? []).map((v, i) => {
    const c = record(v)
    keys(c, ['attribute', 'amount'])
    const path = 'data.costs[' + i + '].amount'
    const amount = finite(c.amount, path)
    if (amount < 0) fail('NegativeCost', path)
    return { attribute: tag(c.attribute), amount }
  })
  const triggers: AbilityTrigger[] = array(data.triggers ?? []).map((v) => {
    const t = record(v)
    const kind = choice(t.kind, [
      'GameplayEvent',
      'OwnedTagAdded',
      'OwnedTagPresent',
      'OnGranted',
      'InputTriggered',
      'WhileInputActive',
    ])
    keys(t, kind === 'OnGranted' ? ['kind'] : ['kind', 'tag'])
    return kind === 'OnGranted' ? { kind } : { kind, tag: tag(t.tag) }
  })
  const identities = triggers.map((t) => t.kind + ':' + ('tag' in t ? t.tag : ''))
  if (new Set(identities).size !== identities.length) fail('DuplicateTrigger')
  return freeze({
    schemaVersion: 1,
    kind,
    id,
    data: {
      spendPolicy:
        data.spendPolicy === undefined ? undefined : extension(data.spendPolicy, 'ResourceSpendPolicy'),
      compensation:
        data.compensation === undefined ? undefined : extension(data.compensation, 'CompensationPolicy'),
      group: choice(data.group ?? 'Independent', [
        'Independent',
        'ExclusiveReplaceable',
        'ExclusiveBlocking',
      ]),
      assetTags: array(data.assetTags ?? []).map(tag),
      cancelQuery: query(data.cancelQuery ?? { op: 'Any' }),
      blockQuery: query(data.blockQuery ?? { op: 'Any' }),
      canCancel:
        data.canCancel === undefined
          ? true
          : typeof data.canCancel === 'boolean'
            ? data.canCancel
            : extension(data.canCancel, 'Requirement'),
      customRequirements: array(data.customRequirements ?? []).map((v) => extension(v, 'Requirement')),
      implementation: extensionId(ref.id),
      parameters,
      costs,
      cooldown: data.cooldown === undefined ? undefined : tag(data.cooldown),
      requirements: query(data.requirements),
      targetRequirements: query(data.targetRequirements),
      requiresTarget: bool(data.requiresTarget),
      ownedTags: array(data.ownedTags ?? []).map(tag),
      concurrency: choice(data.concurrency ?? 'RejectWhileActive', [
        'RejectWhileActive',
        'Parallel',
        'Restart',
      ]),
      triggers,
    },
  })
}
/** Reject duplicate object keys before JSON.parse can erase them. */
export function parseDefinitionJSON(text: string): Result<unknown> {
  return boundary(() => {
    let i = 0
    const white = () => {
      while (/\s/.test(text[i] ?? '') && i < text.length) i++
    }
    const string = (): string => {
      const start = i++
      let escaped = false
      while (i < text.length) {
        const c = text[i++]!
        if (!escaped && c === '"') return JSON.parse(text.slice(start, i)) as string
        if (!escaped && c === '\\') escaped = true
        else escaped = false
      }
      return fail('InvalidJSON')
    }
    const value = (depth: number): void => {
      if (depth > 128) fail('JSONDepthExceeded')
      white()
      if (text[i] === '"') {
        string()
        return
      }
      if (text[i] === '{') {
        i++
        white()
        const seen = new Set<string>()
        if (text[i] === '}') {
          i++
          return
        }
        for (;;) {
          white()
          if (text[i] !== '"') fail('InvalidJSON')
          const key = string()
          if (seen.has(key)) fail('DuplicateKey', key)
          seen.add(key)
          white()
          if (text[i++] !== ':') fail('InvalidJSON')
          value(depth + 1)
          white()
          const c = text[i++]
          if (c === '}') return
          if (c !== ',') fail('InvalidJSON')
        }
      }
      if (text[i] === '[') {
        i++
        white()
        if (text[i] === ']') {
          i++
          return
        }
        for (;;) {
          value(depth + 1)
          white()
          const c = text[i++]
          if (c === ']') return
          if (c !== ',') fail('InvalidJSON')
        }
      }
      const start = i
      while (i < text.length && !/[\s,\]}]/.test(text[i]!)) i++
      if (i === start) fail('InvalidJSON')
    }
    value(0)
    white()
    if (i !== text.length) fail('InvalidJSON')
    return JSON.parse(text) as unknown
  })
}
/** Definitions are owned by one registry. A session seals it before use. */
export class DefinitionRegistry {
  #values = new Map<string, Definition>()
  #source: unknown[] = []
  get source() {
    return this.#source.slice()
  }
  find(kind: Definition['kind'], id: string) {
    return this.#values.get(kind + ':' + id)
  }
  dependencies(inputs: readonly { output: string }[]) {
    const reads = new Set(inputs.map((i) => 'output.' + i.output))
    const writes = new Set<string>()
    const emits = new Set<string>()
    for (const d of this.#values.values()) {
      if (d.kind === 'Ability') {
        for (const c of d.data.costs) {
          reads.add(c.attribute)
          writes.add(c.attribute)
        }
        for (const t of d.data.ownedTags) writes.add(t)
        for (const t of d.data.triggers) if ('tag' in t) reads.add(t.tag)
        if (d.data.cooldown) reads.add(d.data.cooldown)
        reads.add(d.data.implementation)
      }
      if (d.kind === 'Effect') {
        if (d.data.cue) emits.add(d.data.cue)
        for (const t of d.data.grantedTags) writes.add(t)
        for (const m of d.data.modifiers) {
          writes.add(m.attribute)
          if (m.magnitude.kind === 'Attribute') reads.add(m.magnitude.from + '.' + m.magnitude.attribute)
        }
        for (const e of d.data.executions) reads.add(e.id)
      }
      if (d.kind === 'AttributeSet')
        for (const a of d.data.attributes) {
          if (a.maximumAttribute) reads.add(a.maximumAttribute)
          for (const t of a.thresholds) writes.add(t.tag)
        }
    }
    return { reads: [...reads], writes: [...writes], emits: [...emits] }
  }
  #sealed = false
  #tags = new TagDictionary()
  /** Enabled once a sealed registry holds at least one TagDictionary definition. */
  get tags(): TagDictionary {
    return this.#tags
  }
  prepare(input: unknown): Result<Definition> {
    return boundary(() => {
      if (this.#sealed) fail('RegistrySealed')
      // JSON-shaped callers and nested parameters must never retain writable references.
      const definition = prepare(structuredClone(input))
      const key = `${definition.kind}:${definition.id}`
      if (this.#values.has(key)) fail('DuplicateDefinition')
      this.#source.push(freeze(JSON.parse(JSON.stringify(input))))
      this.#values.set(key, definition)
      return definition
    })
  }
  seal(
    abilityIds: ReadonlySet<string> = new Set(),
    validateExtension: (ref: ExtensionReference) => void = () => fail('UnknownExtension'),
    validateAbility: (
      definition: AbilityDefinition,
      tags: TagDictionary,
      attributes: ReadonlySet<string>,
    ) => void = () => {},
    validateEffect: (definition: EffectDefinition) => void = () => {},
  ): Result<void> {
    return boundary(() => {
      const linked = <K extends Definition['kind']>(kind: K, id: string, path: string) => {
        const value = this.find(kind, id)
        if (!value) fail('UnknownDefinition', path)
        return value as Extract<Definition, { kind: K }>
      }
      const check = (ref: ExtensionReference, path: string) => {
        try {
          validateExtension(ref)
        } catch (error) {
          if (!(error instanceof CommandError)) throw error
          const field =
            error.code === 'UnknownExtension'
              ? '.id'
              : error.path
                ? `.parameters.${error.path.replace(/^\./, '')}`
                : '.parameters'
          fail(error.code, path + field)
        }
      }
      for (const d of this.#values.values())
        if (d.kind === 'Ability') {
          d.data.customRequirements.forEach((ref, i) =>
            check(ref, `Ability.${d.id}.data.customRequirements[${i}]`),
          )
          if (d.data.compensation) check(d.data.compensation, `Ability.${d.id}.data.compensation`)
          if (d.data.spendPolicy) check(d.data.spendPolicy, `Ability.${d.id}.data.spendPolicy`)
          if (typeof d.data.canCancel !== 'boolean')
            check(d.data.canCancel, `Ability.${d.id}.data.canCancel`)
          if (!abilityIds.has(d.data.implementation))
            fail('UnknownExtension', `Ability.${d.id}.data.implementation.id`)
          if (d.data.cooldown) {
            const path = `Ability.${d.id}.data.cooldown`
            const effect = linked('Effect', d.data.cooldown, path)
            if (effect.data.durationType === 'Instant' || effect.data.grantedTags.length === 0)
              fail('InvalidCooldown', path)
          }
        }
      for (const d of this.#values.values()) {
        if (d.kind === 'Effect') {
          validateEffect(d)
          d.data.executions.forEach((ref, i) => check(ref, `Effect.${d.id}.data.executions[${i}]`))
          const magnitudes = [
            ...d.data.modifiers.map((m, i) => [`modifiers[${i}].magnitude`, m.magnitude] as const),
            ['duration', d.data.duration] as const,
            ['period', d.data.period] as const,
          ]
          for (const [field, m] of magnitudes)
            if (m?.kind === 'Custom') check(m.extension, `Effect.${d.id}.data.${field}.extension`)
          if (d.data.stacking.key) check(d.data.stacking.key, `Effect.${d.id}.data.stacking.key`)
          d.data.grantedAbilities.forEach((a, i) =>
            linked('Ability', a.definition, `Effect.${d.id}.data.grantedAbilities[${i}].definition`),
          )
        }
        if (d.kind === 'AttributeSet')
          for (const [i, a] of d.data.attributes.entries())
            a.rules.forEach((ref, j) =>
              check(ref, `AttributeSet.${d.id}.data.attributes[${i}].rules[${j}]`),
            )
        if (d.kind === 'AbilitySet') {
          const path = `AbilitySet.${d.id}.data`
          d.data.attributes.forEach((id, i) => linked('AttributeSet', id, `${path}.attributes[${i}]`))
          d.data.abilities.forEach((a, i) =>
            linked('Ability', a.definition, `${path}.abilities[${i}].definition`),
          )
          d.data.effects.forEach((e, i) =>
            linked('Effect', e.definition, `${path}.effects[${i}].definition`),
          )
        }
      }
      const checked = new Set<string>(),
        visiting = new Set<string>()
      const visit = (effect: EffectDefinition, at: string) => {
        if (checked.has(effect.id)) return
        if (visiting.has(effect.id)) fail('EffectChainCycle', at)
        visiting.add(effect.id)
        const edge = (id: string, field: string) => {
          const path = `Effect.${effect.id}.data.${field}`
          visit(linked('Effect', id, path), path)
        }
        effect.data.followUps.forEach((child, i) => edge(child.effect, `followUps[${i}].effect`))
        if (effect.data.stacking.overflowEffect)
          edge(effect.data.stacking.overflowEffect, 'stacking.overflowEffect')
        visiting.delete(effect.id)
        checked.add(effect.id)
      }
      for (const d of this.#values.values()) if (d.kind === 'Effect') visit(d, d.id)
      for (const d of this.#values.values())
        if (d.kind === 'Effect')
          for (const [field, m] of [
            ...d.data.modifiers.map((m, i) => [`modifiers[${i}].magnitude`, m.magnitude] as const),
            ['duration', d.data.duration] as const,
            ['period', d.data.period] as const,
          ])
            if (m?.curve !== undefined && !this.#values.has(`Curve:${m.curve}`))
              fail('UnknownDefinition', `Effect.${d.id}.data.${field}.curve`)
      // Extension parameters may refer to later rows and dictionary parents.
      // Validate them against the complete library before sealing any state.
      const dictionary = this.dictionary()
      const attributes = new Set<string>()
      for (const d of this.#values.values())
        if (d.kind === 'AttributeSet') for (const a of d.data.attributes) attributes.add(a.id)
      for (const d of this.#values.values())
        if (d.kind === 'Ability') validateAbility(d, dictionary, attributes)
      this.#tags = dictionary
      this.#sealed = true
    })
  }
  curve(id: string): CurveData {
    return (this.get('Curve', id) as Extract<Definition, { kind: 'Curve' }>).data
  }
  private dictionary(): TagDictionary {
    const values = [...this.#values.values()]
    if (!values.some((d) => d.kind === 'TagDictionary')) return new TagDictionary()
    const dictionary = new TagDictionary(
      values.flatMap((d) => [
        d.id,
        ...(d.kind === 'TagDictionary' ? d.data.tags : []),
        ...(d.kind === 'AttributeSet' ? d.data.attributes.map((a) => a.id) : []),
      ]),
    )
    const check = (value: string, path: string) => dictionary.check(value, path)
    const list = (values: readonly string[], path: string) =>
      values.forEach((t, i) => check(t, `${path}[${i}]`))
    const queries = (p: string, entries: Readonly<Record<string, TagQuery>>) => {
      for (const [field, q] of Object.entries(entries)) dictionary.checkQuery(q, `${p}.${field}`)
    }
    const magnitude = (m: Magnitude | undefined, path: string) => {
      if (m?.kind === 'SetByCaller') check(m.tag, `${path}.tag`)
    }
    const grants = (values: readonly AbilityGrant[], path: string) =>
      values.forEach((g, i) => {
        if (g.inputTag !== undefined) check(g.inputTag, `${path}[${i}].inputTag`)
      })
    for (const d of values) {
      const p = `${d.kind}.${d.id}.data`
      if (d.kind === 'Effect') {
        const e = d.data
        e.modifiers.forEach((m, i) => {
          magnitude(m.magnitude, `${p}.modifiers[${i}].magnitude`)
          queries(`${p}.modifiers[${i}]`, {
            source: m.source,
            target: m.target,
          })
        })
        magnitude(e.duration, `${p}.duration`)
        magnitude(e.period, `${p}.period`)
        queries(p, {
          blockAbilities: e.blockAbilities,
          ongoing: e.ongoing,
          immunity: e.immunity,
          removeEffectsQuery: e.removeEffectsQuery,
          requirements: e.requirements,
        })
        if (e.cue !== undefined) check(e.cue, `${p}.cue`)
        list(e.grantedTags, `${p}.grantedTags`)
        list(e.assetTags, `${p}.assetTags`)
        grants(e.grantedAbilities, `${p}.grantedAbilities`)
      }
      if (d.kind === 'Ability') {
        const a = d.data
        list(a.assetTags, `${p}.assetTags`)
        list(a.ownedTags, `${p}.ownedTags`)
        queries(p, {
          cancelQuery: a.cancelQuery,
          blockQuery: a.blockQuery,
          requirements: a.requirements,
          targetRequirements: a.targetRequirements,
        })
        a.triggers.forEach((t, i) => {
          if ('tag' in t) check(t.tag, `${p}.triggers[${i}].tag`)
        })
      }
      if (d.kind === 'AttributeSet')
        d.data.attributes.forEach((a, i) =>
          a.thresholds.forEach((t, j) => check(t.tag, `${p}.attributes[${i}].thresholds[${j}].tag`)),
        )
      if (d.kind === 'AbilitySet') {
        list(d.data.tags, `${p}.tags`)
        grants(d.data.abilities, `${p}.abilities`)
        d.data.effects.forEach((e, i) => {
          for (const key of Object.keys(e.setByCaller))
            check(key, `${p}.effects[${i}].setByCaller.${key}`)
        })
      }
    }
    return dictionary
  }
  get(kind: Definition['kind'], id: string): Definition {
    const result = this.#values.get(`${kind}:${id}`)
    if (!result) fail('UnknownDefinition', id)
    return result
  }
  effect(id: string): EffectDefinition {
    return this.get('Effect', id) as EffectDefinition
  }
  set(id: string): SetDefinition {
    return this.get('AbilitySet', id) as SetDefinition
  }
  ability(id: string): AbilityDefinition {
    return this.get('Ability', id) as AbilityDefinition
  }
}
