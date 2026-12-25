// Only semantic state crosses the boundary. In particular, no listeners,
// callback closures, renderer objects, host handles or linked functions.
import { waitSchema } from './suspension.js'
import { z } from 'zod'
import { fail, finite, freeze, makeHandle, type Handle, type HandleKind } from './contracts.js'
import type { AbilityDefinition, DefinitionRegistry } from './definitions.js'
import { sameData } from '../../declarations.js'
import { tag } from './tags.js'
import { AttributeModel } from './attributes.js'
import type { DataValue } from '../../composition/schema.js'
import type {
  State,
  AbilitySystem,
  Effect,
  Activation,
  Grant,
  RandomStream,
  CommitReceipt,
  CompensationReceipt,
} from './runtime.js'
import { Scope } from './tasks.js'
import { debitKey, type ContributionDebit } from './resources.js'

const count = z.int().nonnegative()
const pos = z.int().positive()
const text = z.string().min(1)
const n = z.number()
const bool = z.boolean()
const bag = z.record(text, n)
const value = z.record(z.string(), z.json())
const costs = z.array(
  z.strictObject({ attribute: text, baseSpent: n.nonnegative(), currentDecrease: n }),
)
const owner = <K extends HandleKind>(kind: K) =>
  z.strictObject({ kind: z.literal(kind), systemId: pos, id: pos, generation: z.literal(1) })
const debitSchema = z.strictObject({
  contribution: owner('Contribution'),
  amount: n.nonnegative(),
  modifierIndex: count,
})
const grants = z.strictObject({
  handle: owner('Ability'),
  definition: text,
  level: pos,
  pendingRemoval: bool,
  inputTag: text.optional(),
  sourceObject: z.string().optional(),
  effectOwner: pos.optional(),
  grantIndex: count.optional(),
  removal: z.enum(['CancelImmediately', 'RemoveOnEnd']).optional(),
  cooldownScale: n.optional(),
  state: value.optional(),
})
const casts = z.strictObject({
  handle: owner('Activation'),
  grant: owner('Ability'),
  definition: text,
  level: pos,
  active: z.literal(true),
  state: value.optional(),
  target: pos.optional(),
  combat: value.optional(),
  setByCaller: bag.optional(),
  trigger: value.optional(),
  triggerEvent: value.optional(),
  cooldownScale: n.optional(),
})
const effects = z.strictObject({
  definition: text,
  handle: owner('Effect'),
  contribution: owner('Contribution'),
  contributions: z.array(owner('Contribution')).min(1),
  grantedTags: z.array(text),
  assetTags: z.array(text),
  caller: bag,
  actionId: z.string(),
  parentExecutionId: z.string().optional(),
  stackKey: z.string().optional(),
  inhibited: bool,
  forceInhibited: bool.optional(),
  revision: count,
  expiresAt: n.nonnegative().nullable(),
  level: pos,
  start: n.nonnegative(),
  duration: n.positive().nullable(),
  period: n.positive().nullable(),
  nextPeriod: pos,
  spent: z.array(z.tuple([text, n.nonnegative()])),
  sourceId: pos.nullable(),
  originSourceId: pos.nullable(),
  sourceView: value.optional(),
  targetView: value,
  combat: value.optional(),
  modifiers: z.array(value),
})
const sets = z.strictObject({
  handle: owner('Set'),
  definition: text,
  phase: z.enum(['Applied', 'Removing']),
  attributes: z.array(text),
  tags: z.array(owner('Tag')),
  abilities: z.array(owner('Ability')),
  contributions: z.array(owner('Contribution')),
})
const receipt = z.strictObject({
  definition: text,
  activation: owner('Activation'),
  key: text,
  parts: z
    .array(z.enum(['Cost', 'Cooldown']))
    .min(1)
    .max(2),
  costs,
  contributionCosts: z.array(debitSchema),
  cooldown: owner('Effect').optional(),
  cooldownContribution: owner('Contribution').optional(),
})
const compensation = z.strictObject({
  activation: owner('Activation'),
  commitKey: text,
  key: text,
  policyFingerprint: z.string(),
  requestedBase: bag,
  appliedBase: bag,
  removedCooldown: bool,
  restoredContributions: z.array(debitSchema),
  unavailableContributions: z.array(debitSchema),
})
const counts = z.array(z.tuple([text, count]))
const manualCue = z.strictObject({
  key: text,
  cueTag: text,
  effectId: z.literal(0),
  targetId: pos,
  sourceId: pos,
  duration: z.null(),
  remaining: z.null(),
  magnitude: n.optional(),
  stacks: count.optional(),
  combat: value.optional(),
  parameters: value.optional(),
})
const row = z.strictObject({
  id: pos,
  timeOrder: z.int(),
  version: count,
  nextId: count,
  timeScale: n.positive(),
  executing: bool,
  paused: bool,
  localAnchor: n.nonnegative(),
  worldAnchor: count,
  stepAnchor: count,
  tagRelationships: z.array(value),
  attributeSets: z.array(text),
  ranges: z.array(z.tuple([text, n.nullable(), n.nullable()])),
  bases: bag,
  stacks: counts,
  tags: z.array(z.strictObject({ handle: owner('Tag'), tag: text })),
  effects: z.array(effects),
  grants: z.array(grants),
  activations: z.array(casts),
  sets: z.array(sets),
  receipts: z.array(receipt),
  compensations: z.array(z.tuple([text, compensation])),
  refundedCooldown: z.array(text),
  held: z.array(text),
  inputEpochs: counts,
  triggerEpochs: counts,
  manual: z.array(z.tuple([pos, manualCue])),
  timerId: count,
  waits: z.array(waitSchema),
  cues: z.strictObject({
    cursor: count,
    nextId: count,
    active: z.array(z.strictObject({ key: text, cursor: pos, cueInstanceId: pos })),
  }),
})
const saved = z.strictObject({
  version: z.literal(1),
  sequence: count,
  advances: count,
  fraction: n.min(-0.5).lt(0.5),
  random: count,
  actors: z.array(row),
  named: z.array(z.tuple([text, pos])),
  completions: z.strictObject({ sequence: count, seen: z.array(text) }),
})
export type SavedActor = z.infer<typeof row>
export function unpackAbilities(
  input: DataValue,
  declared: readonly { id: string; timeOrder: number; attributes: readonly string[] }[],
) {
  const checked = saved.safeParse(input)
  if (!checked.success) fail('InvalidCheckpoint', checked.error.issues[0].path.join('.'))
  const data = checked.data
  if (data.sequence < declared.length) fail('InvalidOwner')
  let previous = 0,
    named = 0
  for (const actor of data.actors) {
    if (actor.id <= previous || actor.id > data.sequence || actor.stepAnchor > data.advances)
      fail('InvalidOwner')
    previous = actor.id
    const initial = declared[actor.id - 1]
    if (initial) {
      const entry = data.named[named++]
      if (
        entry?.[0] !== initial.id ||
        entry[1] !== actor.id ||
        actor.timeOrder !== initial.timeOrder ||
        !sameData(actor.attributeSets, initial.attributes)
      )
        fail('InvalidActor')
    }
  }
  if (named !== data.named.length) fail('InvalidActor')
  return data
}
export function packValues(
  state: State,
  random: RandomStream,
  committed: WeakMap<Handle<'Activation'>, AbilityDefinition>,
): Record<string, unknown> {
  return {
    // Bounds are mutable. Formulas, thresholds and rules come from the
    // linked attribute sets, never from a second copy in every actor row.
    ranges: state.model.definitions
      .filter((a) => a.kind !== 'Meta')
      .map((a) => [a.id, a.min ?? null, a.max ?? null]),
    bases: Object.fromEntries(Object.entries(state.attributes).map(([id, v]) => [id, v.base])),
    tags: [...state.tags.values()],
    stacks: [...state.stacks],
    effects: [...state.effects.values()].map(({ definition, spent, random: stream, ...e }) => {
      if (stream !== random) fail('ExternalRandomStream')
      return { ...e, definition: definition.id, spent: [...spent] }
    }),
    sets: [...state.sets.values()],
    grants: [...state.grants.values()].map(({ scope, definition, ...g }) => {
      if (scope.size) fail('ExternalGrantResource')
      return { ...g, definition: definition.id }
    }),
    activations: [...state.activations.values()].map(({ scope, definition, target, ...a }) => {
      return { ...a, definition: definition.id, target: target?.id }
    }),
    receipts: [...state.receipts.values()].map((r) => ({
      ...r,
      definition: committed.get(r.activation)?.id ?? fail('InvalidReceipt'),
    })),
    compensations: [...state.compensations],
    refundedCooldown: [...state.refundedCooldown],
  }
}
export function readModel(data: SavedActor, registry: DefinitionRegistry) {
  const group = (id: string) => {
    const row = registry.get('AttributeSet', id)
    if (row.kind !== 'AttributeSet') fail('InvalidDefinition')
    return row.data.attributes
  }
  const all = data.attributeSets.flatMap(group)
  for (const kit of data.sets) {
    const added = registry.set(kit.definition).data.attributes.flatMap(group)
    if (
      !sameData(
        added.map((a) => a.id),
        kit.attributes,
      )
    )
      fail('InvalidEquipment')
    all.push(...added)
  }
  const ranges = new Map(data.ranges.map((bounds) => [bounds[0], bounds]))
  if (ranges.size !== data.ranges.length) fail('InvalidRange')
  const model = new AttributeModel(
    all.map((definition) => {
      if (definition.kind === 'Meta') return definition
      const bounds = ranges.get(definition.id)
      if (!bounds) fail('InvalidRange')
      ranges.delete(definition.id)
      const min = bounds[1] ?? undefined,
        max = bounds[2] ?? undefined
      if (min !== undefined && max !== undefined && min > max) fail('InvalidRange')
      return definition.min === min && definition.max === max ? definition : { ...definition, min, max }
    }),
  )
  if (ranges.size) fail('InvalidRange')
  const bases = new Map(Object.entries(data.bases))
  const attributes = model.stage(undefined, new Map(), bases)
  if (bases.size !== Object.keys(attributes).length) fail('InvalidAttributeCount')
  return { model, attributes }
}
type Ref<K extends HandleKind> = Omit<Handle<K>, symbol>
/** Intern the tokens referenced from several rows. Reference equality is
 * part of the receipt, contribution, equipment and cast ownership contract. */
export function readValues(
  data: SavedActor,
  ownerToken: symbol,
  registry: DefinitionRegistry,
  random: RandomStream,
  resolve: (id: number) => AbilitySystem | undefined,
  base: State,
) {
  const handles = new Map<number, Handle>()
  function load<K extends HandleKind>(ref: Ref<K>): Handle<K> {
    if (ref.systemId !== data.id || ref.id > data.nextId) fail('ForeignHandle')
    let known = handles.get(ref.id)
    if (known && known.kind !== ref.kind) fail('InvalidHandleKind')
    if (!known) {
      known = makeHandle(ownerToken, ref.systemId, ref.id, ref.kind)
      handles.set(ref.id, known)
    }
    return known as Handle<K>
  }
  function indexed<T extends { handle: Handle }>(items: T[]) {
    const result = new Map(items.map((item) => [item.handle.id, item]))
    if (result.size !== items.length) fail('DuplicateHandle')
    return result
  }
  const contribution = (entry: Ref<'Contribution'>) => load(entry)
  const debit = (entry: z.infer<typeof debitSchema>): ContributionDebit => ({
    ...entry,
    contribution: load(entry.contribution),
  })
  const effects = indexed(
    data.effects.map((e): Effect => {
      const def = registry.effect(e.definition)
      if (
        def.data.durationType === 'Instant' ||
        e.contributions.length > def.data.stacking.maxStacks ||
        new Set(e.contributions.map((h) => h.id)).size !== e.contributions.length ||
        (e.duration === null) !== (e.expiresAt === null)
      )
        fail('InvalidEffect')
      for (const m of e.modifiers) {
        finite(m.magnitude)
        tag(m.attribute)
      }
      for (const t of e.grantedTags) registry.tags.check(t)
      return {
        ...e,
        definition: def,
        spent: new Map(e.spent),
        random,
        handle: load(e.handle),
        contribution: load(e.contribution),
        contributions: e.contributions.map(contribution),
      } as unknown as Effect
    }),
  )
  const grants = indexed(
    data.grants.map((g): Grant => ({
      ...g,
      scope: new Scope(),
      handle: load(g.handle),
      definition: registry.ability(g.definition),
    })),
  )
  const activations = indexed(
    data.activations.map((a): Activation => {
      if (grants.get(a.grant.id)?.definition.id !== a.definition) fail('MissingGrant')
      if (
        a.combat?.sourceId !== data.id ||
        a.combat.targetId !== a.target ||
        a.combat.abilityId !== a.grant.id ||
        a.combat.abilityDefinition !== a.definition ||
        a.combat.activationId !== a.handle.id
      )
        fail('InvalidCombatContext')
      const target = a.target === undefined ? undefined : resolve(a.target)
      if (a.target !== undefined && !target) fail('StaleTarget')
      return {
        ...a,
        scope: new Scope(),
        target,
        handle: load(a.handle),
        grant: load(a.grant),
        definition: registry.ability(a.definition),
      } as unknown as Activation
    }),
  )
  const sets = indexed(
    data.sets.map((s) => {
      registry.get('AbilitySet', s.definition)
      return {
        ...s,
        handle: load(s.handle),
        abilities: s.abilities.map((h) => load(h)),
        tags: s.tags.map((h) => load(h)),
        contributions: s.contributions.map(contribution),
      }
    }),
  )
  const receipts = new Map<string, CommitReceipt>()
  const committed = new WeakMap<Handle<'Activation'>, AbilityDefinition>()
  for (const { definition, ...entry } of data.receipts) {
    const key = entry.activation.id + ':' + tag(entry.key)
    if (receipts.has(key)) fail('DuplicateReceipt')
    const activation = load(entry.activation)
    const ability = registry.ability(definition)
    const known = committed.get(activation) ?? activations.get(activation.id)?.definition
    const contributionCosts = entry.contributionCosts.map(debit)
    if (
      (known && known !== ability) ||
      new Set(entry.parts).size !== entry.parts.length ||
      new Set(entry.costs.map((c) => tag(c.attribute))).size !== entry.costs.length ||
      new Set(contributionCosts.map(debitKey)).size !== contributionCosts.length ||
      (!entry.parts.includes('Cost') && (entry.costs.length || contributionCosts.length)) ||
      Boolean(entry.cooldown) !== Boolean(entry.parts.includes('Cooldown') && ability.data.cooldown) ||
      (entry.cooldownContribution && !entry.cooldown)
    )
      fail('InvalidReceipt')
    if (entry.cooldown) {
      const effect = effects.get(entry.cooldown.id)
      if (effect && effect.definition.id !== ability.data.cooldown) fail('InvalidReceipt')
    }
    committed.set(activation, ability)
    receipts.set(
      key,
      freeze({
        ...entry,
        activation,
        contributionCosts,
        cooldown: entry.cooldown && load(entry.cooldown),
        cooldownContribution: entry.cooldownContribution && load(entry.cooldownContribution),
      }),
    )
  }
  const compensations = new Map<string, CompensationReceipt>()
  for (const [key, c] of data.compensations) {
    const paid = c.activation.id + ':' + tag(c.commitKey)
    if (!receipts.has(paid) || compensations.has(key) || key !== paid + ':' + tag(c.key))
      fail('InvalidCompensation')
    compensations.set(
      key,
      freeze({
        ...c,
        requestedBase: Object.assign(Object.create(null), c.requestedBase),
        activation: load(c.activation),
        restoredContributions: c.restoredContributions.map(debit),
        unavailableContributions: c.unavailableContributions.map(debit),
      }),
    )
  }
  const manual = data.manual.map(([id, cue]) => ({
    handle: load({ id, kind: 'Cue', systemId: data.id, generation: 1 }),
    cue,
  }))
  const state: State = {
    ...base,
    effects,
    sets,
    grants,
    activations,
    receipts,
    compensations,
    tags: indexed(data.tags.map((t) => ({ handle: load(t.handle), tag: registry.tags.check(t.tag) }))),
    stacks: new Map(data.stacks),
    ...rebuildCredits(receipts, compensations, data.refundedCooldown),
  }
  return { state, handles, committed, manual }
}

// Rebuild the indexes from the ordered receipts. Both capped refunds and
// unavailable sources consume credit, even if the displayed value did not rise.
function rebuildCredits(
  receipts: ReadonlyMap<string, CommitReceipt>,
  compensations: ReadonlyMap<string, CompensationReceipt>,
  cooldowns: readonly string[],
) {
  const refundedBase = new Map<string, Record<string, number>>()
  const refundedContributions = new Map<string, Record<string, number>>()
  const refundedCooldown = new Set(cooldowns)
  if (refundedCooldown.size !== cooldowns.length) fail('InvalidRefund')
  const removed = new Set<string>()
  function credit(index: Map<string, Record<string, number>>, key: string) {
    const current = index.get(key)
    if (current) return current
    const next: Record<string, number> = Object.create(null)
    index.set(key, next)
    return next
  }
  for (const c of compensations.values()) {
    const key = c.activation.id + ':' + c.commitKey
    const paid = receipts.get(key)!
    const base = credit(refundedBase, key)
    const bonuses = credit(refundedContributions, key)
    for (const [id, amount] of Object.entries(c.requestedBase)) {
      const spent = paid.costs.find((cost) => cost.attribute === id)?.baseSpent ?? 0
      if (amount < 0 || amount > spent - (base[id] ?? 0)) fail('InvalidRefund')
      base[id] = finite((base[id] ?? 0) + amount)
    }
    for (const item of [...c.restoredContributions, ...c.unavailableContributions]) {
      const id = debitKey(item)
      const paidBonus = paid.contributionCosts.find((d) => debitKey(d) === id)
      if (!paidBonus || item.amount > paidBonus.amount - (bonuses[id] ?? 0)) fail('InvalidRefund')
      bonuses[id] = finite((bonuses[id] ?? 0) + item.amount)
    }
    if (c.removedCooldown) {
      if (!paid.cooldownContribution || !refundedCooldown.has(key) || removed.has(key))
        fail('InvalidRefund')
      removed.add(key)
    }
  }
  for (const key of refundedCooldown)
    if (!receipts.get(key)?.parts.includes('Cooldown') || !refundedBase.has(key)) fail('InvalidRefund')
  return { refundedBase, refundedContributions, refundedCooldown }
}

/** The runtime uses undefined for optional members; data omits them. */
export function jsonValues(value: unknown): DataValue {
  return JSON.parse(
    JSON.stringify(value, (_, item) => {
      if (typeof item === 'number') finite(item)
      if (typeof item === 'function' || typeof item === 'symbol' || typeof item === 'bigint')
        fail('InvalidCheckpoint')
      return item
    }),
  )
}
