import { eventBatchSchema, type EventMessage } from './batch.js'
import { removeEntities } from './relations.js'
import { placementOf } from './model.js'
import { definitionsOf } from './assembly.js'
import * as z from 'zod'
import { checkGameTree } from './game-tree.js'
import { checkTree, freeze, sameData } from '../declarations.js'
import { EngineFault, issue, type SourcePath } from '../result.js'
import {
  id,
  functionSchema,
  type FunctionDefinition,
  type Game,
  operationOptions,
  storedChangeSchema,
  type StoredChange,
  component,
  relationship,
  entitySchema,
  type Entity,
  type Component,
  type Relation,
  type System,
} from './schema.js'
import { Relink } from './revision.js'
import { linkGame, type Layout, type RuleInfo } from './plan.js'
import type { Part } from './dsl.js'
import type { Lambda } from './functional.js'

const command = z.discriminatedUnion('kind', [
  eventBatchSchema,
  z.strictObject({ kind: z.literal('replaceFunction'), name: id, value: functionSchema }),
  storedChangeSchema.extend({ kind: z.literal('store') }),
  z.strictObject({ kind: z.literal('atRevision'), revision: z.uint32().positive() }),
  z.strictObject({ kind: z.literal('requireLink'), id, relation: id, to: id }),
  z.strictObject({ kind: z.literal('spawn'), entity: entitySchema }),
  z.strictObject({ kind: z.literal('despawn'), id }),
  z.strictObject({ kind: z.literal('attach'), id, component }),
  z.strictObject({ kind: z.literal('detach'), id, component: id }),
  z.strictObject({ kind: z.literal('connect'), id, relation: relationship }),
  z.strictObject({
    kind: z.literal('disconnect'),
    id,
    relation: id,
    to: id.optional(),
    ifPresent: z.boolean().optional(),
  }),
  z.strictObject({
    kind: z.literal('updateLink'),
    id,
    relation: id,
    to: id,
    fields: z.record(id, operationOptions),
  }),
])
export const maxStructuralChanges = 8192
export const changeSchema = z.array(command).min(1).max(maxStructuralChanges)
export type StructuralChange = z.infer<typeof command>
export type EntityHandle = Readonly<{ id: string; generation: number }>
export type EditReport = Readonly<{
  generation: number
  spawned: string[]
  despawned: string[]
  cancelledWaits: number
}>
/** Replace an existing pure numerical definition without resetting the running game.
 * Only revision checks and other compatible replacements can share this edit. */
export const replaceFunction = (name: string, value: FunctionDefinition | Lambda): StructuralChange => ({
  kind: 'replaceFunction',
  name,
  value: value as FunctionDefinition,
})
/** Reject the whole edit when the structure has changed since this revision. */
export const atRevision = (revision: number): StructuralChange => ({ kind: 'atRevision', revision })
/** Reject the whole edit unless this relation link already exists. */
export const requireLink = (id: string, relation: string, to: string): StructuralChange => ({
  kind: 'requireLink',
  id,
  relation,
  to,
})
/** Let a system start without any matching entity, for games that spawn them later. */
export const dynamic = (system: System): System => ({ ...system, allowEmpty: true })
/** Add an entity to a running game through edit. */
export const spawn = (entity: Entity): StructuralChange => ({ kind: 'spawn', entity })
/** Replace one non-numeric field in the same candidate as the other edits. */
export const store = (
  target: StoredChange['target'],
  value: StoredChange['value'],
): StructuralChange => ({ kind: 'store', target, value })
/** Remove an entity from a running game through edit. */
export const despawn = (id: string): StructuralChange => ({ kind: 'despawn', id })
/** Add a component to an entity of a running game. */
export const attach = (id: string, component: Component): StructuralChange => ({
  kind: 'attach',
  id,
  component,
})
/** Remove a component from an entity of a running game. */
export const detach = (id: string, component: string): StructuralChange => ({
  kind: 'detach',
  id,
  component,
})
/** Add a relation link in a running game. */
export const connect = (id: string, relation: Relation): StructuralChange => ({
  kind: 'connect',
  id,
  relation,
})
/** Remove a relation link in a running game. */
export const disconnect = (
  id: string,
  relation: string,
  to?: string,
  ifPresent = false,
): StructuralChange => ({
  kind: 'disconnect',
  id,
  relation,
  ...(to !== undefined && { to }),
  ...(ifPresent && { ifPresent }),
})
/** Change the fields of an existing relation link. */
export const updateLink = (
  id: string,
  relation: string,
  to: string,
  fields: NonNullable<Relation['fields']>,
): StructuralChange => ({ kind: 'updateLink', id, relation, to, fields })
/** Combine structural edits into one batch that is applied together. */
export function changes(...parts: Part<StructuralChange>[]): readonly StructuralChange[] {
  const batch = parts.flat()
  checkTree(batch)
  return freeze(changeSchema.parse(batch))
}

// Surviving columns still belong to the command that supplied them, even
// after several same-ID replacements and changes in column order. Resolve
// provenance only on error so a normal edit needs no separate index.
function changedComponent(
  path: SourcePath,
  entities: readonly Entity[],
  batch: readonly StructuralChange[],
) {
  const [group, row, key, col, ...tail] = path
  if (group !== 'entities' || typeof row !== 'number' || key !== 'components' || typeof col !== 'number')
    return
  const item = entities[row]?.components[col]
  if (!item) return
  for (let i = batch.length - 1; i >= 0; i--) {
    const op = batch[i]
    if (op.kind === 'attach' && op.component === item) return ['changes', i, 'component', ...tail]
    if (op.kind !== 'spawn' || op.entity.id !== entities[row].id) continue
    const at = op.entity.components.indexOf(item)
    if (at >= 0) return ['changes', i, 'entity', 'components', at, ...tail]
  }
}

type Members = Pick<Map<string, Entity>, 'get' | 'has' | 'set'> & {
  /** Delete one entity with everything its relations take along. */
  remove(id: string, path: SourcePath): Iterable<string>
}
/** Apply the commands to a private set of entities, in the order given. */
function collect(
  old: Layout,
  batch: readonly StructuralChange[],
  revision: number,
  definitions: ReturnType<typeof definitionsOf>,
  members: Members,
) {
  const events: EventMessage[] = []
  const spawned = new Set<string>(),
    despawned = new Set<string>(),
    reset = new Set<string>()
  for (const [i, op] of batch.entries()) {
    if (op.kind === 'store' || op.kind === 'replaceFunction') continue
    if (op.kind === 'batch') {
      events.push(...op.items)
      continue
    }
    if (op.kind === 'atRevision') {
      if (op.revision !== revision)
        throw new EngineFault(
          issue('ecs.staleRevision', {
            kind: 'rejection',
            path: ['changes', i, 'revision'],
            context: { expected: op.revision, actual: revision, committed: false },
          }),
        )
      continue
    }
    if (op.kind === 'requireLink') {
      if (!old.relationships.has(op.id, op.relation, op.to))
        throw new EngineFault(
          issue('relation.required', {
            kind: 'rejection',
            path: ['changes', i],
            context: { entity: op.id, relation: op.relation, to: op.to, committed: false },
          }),
        )
      continue
    }
    const id = op.kind === 'spawn' ? op.entity.id : op.id
    const conflict = (code: string, field: string): never => {
      throw new EngineFault(
        issue('ecs.' + code, {
          kind: 'rejection',
          phase: 'compile',
          path: ['changes', i, field],
          context: { entity: id },
        }),
      )
    }
    if (op.kind === 'spawn') {
      if (members.has(id)) conflict('duplicate', 'entity')
      members.set(id, definitions.place(op.entity, ['changes', i, 'entity']))
      spawned.add(id)
      continue
    }
    const member = members.get(id) ?? conflict('missing', 'id')
    if (op.kind === 'despawn') {
      const removed = members.remove(id, ['changes', i, 'id'])
      for (const key of removed) if (!spawned.delete(key)) despawned.add(key)
      continue
    }
    if (op.kind === 'attach' || op.kind === 'detach') {
      const name = op.kind === 'attach' ? op.component.id : op.component
      const inherited =
        member.bases?.length &&
        placementOf(new Map(Object.entries(definitions.templates)), member, [
          'entities',
          i,
        ]).inheritedNames.has(name)
      const found = !!inherited || member.components.some((c) => c.id === name)
      if (found === (op.kind === 'attach')) conflict(found ? 'duplicate' : 'missing', 'component')
      const components =
        op.kind === 'attach'
          ? [...member.components, definitions.register(op.component, ['changes', i, 'component'])]
          : member.components.filter((c) => c.id !== name)
      const next = { ...member, components }
      if (op.kind === 'detach') {
        if (inherited) next.omit = [...(member.omit ?? []), name]
        if (next.values && Object.hasOwn(next.values, name)) {
          next.values = { ...next.values }
          delete next.values[name]
        }
      }
      members.set(id, next)
      reset.add(id + '.' + name)
    } else {
      const name = op.kind === 'connect' ? op.relation.id : op.relation
      const links = member.relations ?? []
      const to = op.kind === 'connect' ? op.relation.to : op.to
      const matches = links.filter((link) => link.id === name && (to === undefined || to === link.to))
      if (matches.length > 1) conflict('ambiguous', 'relation')
      if (op.kind === 'disconnect' && op.ifPresent && !matches.length) continue
      if (!!matches.length === (op.kind === 'connect'))
        conflict(matches.length ? 'duplicate' : 'missing', 'relation')
      const relations =
        op.kind === 'connect'
          ? [...links, op.relation]
          : op.kind === 'disconnect'
            ? links.filter((link) => link !== matches[0])
            : links.map((link) => {
                if (link !== matches[0]) return link
                const type = old.relationships.types.get(name)
                for (const field of Object.keys(op.fields)) {
                  const schema = type?.fields?.[field]
                  if (schema && 'immutable' in schema && schema.immutable)
                    conflict('immutable', 'fields')
                }
                return { ...link, fields: { ...link.fields, ...op.fields } }
              })
      members.set(id, { ...member, relations })
    }
  }
  return { events, spawned, despawned, reset }
}
const tooManyParts = (entity: Entity) =>
  entity.components.length > 128 || (entity.relations?.length ?? 0) > 128

/** The entities an edit touches, above the rows of the live plan. Nothing here
 * depends on the size of the game. */
class Draft implements Members {
  readonly own = new Map<string, Entity | undefined>()
  private readonly places = new Map<string, number>()
  private last = 2 ** 40
  constructor(private readonly old: Layout) {}
  has(id: string) {
    return this.own.has(id) ? this.own.get(id) !== undefined : this.old.rowOf(id) !== undefined
  }
  get(id: string) {
    return this.own.has(id) ? this.own.get(id) : this.old.rowOf(id)?.source
  }
  set(id: string, entity: Entity): Map<string, Entity> {
    if (!this.has(id)) this.places.set(id, this.last++)
    this.own.set(id, entity)
    // Chaining is never used here.
    return this as unknown as Map<string, Entity>
  }
  /** Edges at one entity in document order, which decides the reported order. */
  private edgesAt(id: string) {
    const { relationships } = this.old
    const place = (row: string) => this.places.get(row) ?? this.old.rowOf(row)!.serial
    const edges: { from: string; to: string; name: string; at: number; index: number }[] = []
    const add = (from: string, to: string, name: string, index: number) =>
      edges.push({ from, to, name, at: place(from), index })
    for (const [index, link] of (this.get(id)!.relations ?? []).entries())
      add(id, link.to, link.id, index)
    for (const { from, relation, path } of relationships.touching(id, 'to'))
      if (from !== id && !this.own.has(from)) add(from, id, relation, Number(path.at(-1)))
    for (const [from, entity] of this.own)
      if (from !== id)
        for (const [index, link] of (entity?.relations ?? []).entries())
          if (link.to === id) add(from, id, link.id, index)
    return edges
      .sort((a, b) => a.at - b.at || a.index - b.index)
      .map(({ from, to, name }) => ({ from, to, type: relationships.types.get(name) }))
  }
  remove(first: string) {
    const removed = new Set([first])
    const survivors = new Set<string>()
    const edges = []
    for (const id of removed)
      for (const edge of this.edgesAt(id)) {
        const { from, to, type } = edge
        edges.push(edge)
        if (from === id && type?.onSourceDelete === 'cascade') removed.add(to)
        if (to === id && type?.onTargetDelete === 'cascade') removed.add(from)
      }
    for (const { from, to, type } of edges) {
      if (!type || removed.has(from) === removed.has(to)) continue
      const policy = removed.has(from) ? type.onSourceDelete : type.onTargetDelete
      if ((policy ?? 'restrict') === 'restrict') throw new Relink('refused')
      if (!removed.has(from)) survivors.add(from)
    }
    const { types } = this.old.relationships
    for (const id of survivors) {
      const member = this.get(id)!
      const relations = member.relations!.filter((link) => !removed.has(link.to) || !types.has(link.id))
      this.own.set(id, { ...member, relations })
    }
    for (const id of removed) {
      this.own.set(id, undefined)
      this.places.delete(id)
    }
    return removed
  }
}

/** Describe an edit by the entities it touches. */
export function draftEdit(old: Layout, batch: readonly StructuralChange[], revision: number) {
  if (batch.some((op) => op.kind === 'replaceFunction')) throw new Relink('definitions')
  const definitions = definitionsOf(old.header)
  const count = () => Object.keys(definitions.types).length + Object.keys(definitions.templates).length
  const known = count()
  const members = new Draft(old)
  const { events, spawned, despawned, reset } = collect(old, batch, revision, definitions, members)
  if (count() !== known) throw new Relink('definitions')
  const added = new Map<string, Entity>(),
    changed = new Map<string, Entity>()
  for (const id of spawned) added.set(id, members.get(id)!)
  for (const [id, entity] of members.own) if (entity && !spawned.has(id)) changed.set(id, entity)
  for (const group of [added, changed])
    for (const entity of group.values()) {
      checkGameTree({ entities: [entity] })
      if (tooManyParts(entity)) throw new Relink('refused')
      freeze(entity)
    }
  for (const key of reset) if (!changed.has(key.slice(0, key.indexOf('.')))) reset.delete(key)
  return { events, spawned, despawned, delta: { removed: despawned, added, changed, reset } }
}

function incompatible(path: SourcePath, reason: string): never {
  throw new EngineFault(
    issue('live.incompatible', {
      kind: 'rejection',
      phase: 'compile',
      path,
      context: { reason, restart: true },
    }),
  )
}

// The linker checks references, scope, arity, units, expansion limits and recursion.
// Restrict both sides of the replacement, including transitively called functions.
function checkArithmetic(source: Game, names: Set<string>) {
  const pending = new Set(names)
  function visit(value: FunctionDefinition['body'], path: SourcePath) {
    if (typeof value === 'number') return
    if (!Array.isArray(value)) {
      switch (value.kind) {
        case 'local':
          return
        case 'invoke':
          pending.add(value.function)
          value.args.forEach((v, i) => visit(v, [...path, 'args', i]))
          return
        case 'add':
        case 'multiply':
        case 'divide':
        case 'min':
        case 'max':
          visit(value.left, [...path, 'left'])
          visit(value.right, [...path, 'right'])
          return
      }
    }
    incompatible(path, 'pureNumber')
  }
  for (const name of pending) {
    const fn = source.functions![name]
    visit(fn.body, ['functions', name, 'body'])
    for (const [key, value] of Object.entries(fn.bound ?? {}))
      visit(value, ['functions', name, 'bound', key])
  }
}

function rebind(source: Game, batch: readonly StructuralChange[], names: Set<string>): Game {
  const functions = { ...source.functions }
  for (const [i, op] of batch.entries()) {
    if (op.kind === 'atRevision') continue
    if (op.kind !== 'replaceFunction') incompatible(['changes', i], 'mixedEdit')
    const { name, value } = op
    if (!Object.hasOwn(functions, name))
      throw new EngineFault(
        issue('function.missing', {
          kind: 'rejection',
          phase: 'compile',
          path: ['changes', i, 'name'],
          context: { id: name },
        }),
      )
    if (names.has(name)) incompatible(['changes', i, 'name'], 'duplicate')
    const previous = functions[name]
    if (!sameData(previous.parameters, value.parameters))
      incompatible(['functions', name, 'parameters'], 'signature')
    if (!sameData(Object.keys(previous.bound ?? {}).sort(), Object.keys(value.bound ?? {}).sort()))
      incompatible(['functions', name, 'bound'], 'signature')
    names.add(name)
    functions[name] = value
  }
  return { ...source, functions }
}

/** Assemble a candidate without editing any objects referenced by the live plan.
 * Link once after all changes so both forward references and swaps are possible. */
export function restructure(old: Layout, batch: readonly StructuralChange[], revision: number) {
  const replacements = new Set<string>()
  const changed = batch.some((op) => op.kind === 'replaceFunction')
    ? rebind(old.ir, batch, replacements)
    : undefined
  const definitions = definitionsOf(old.ir)
  const table = new Map<string, Entity>()
  for (const entity of old.ir.entities) table.set(entity.id, entity)
  const { events, spawned, despawned, reset } = collect(old, batch, revision, definitions, {
    has: (id) => table.has(id),
    get: (id) => table.get(id),
    set: (id, entity) => table.set(id, entity),
    remove: (id, path) => removeEntities(table, old.relationships.types, id, path),
  })
  const ir = changed ?? definitions.build([...table.values()])
  checkGameTree(ir)
  if (ir.entities.some(tooManyParts))
    throw new EngineFault(issue('ecs.capacity', { phase: 'compile', path: ['changes'] }))
  let layout: Layout
  try {
    layout = linkGame(freeze(ir), old.registry, old.settings, old.collection)
  } catch (error) {
    if (error instanceof EngineFault) {
      const path = changedComponent(error.data.path, ir.entities, batch)
      if (path) throw new EngineFault({ ...error.data, path })
      const { placement } = error.data.context
      if (Array.isArray(placement) && placement[0] === 'entities' && typeof placement[1] === 'number') {
        const id = ir.entities[placement[1]]?.id
        const index = batch.findLastIndex((op) => op.kind === 'spawn' && op.entity.id === id)
        if (index >= 0)
          throw new EngineFault({
            ...error.data,
            context: { ...error.data.context, request: ['changes', index, 'entity'] },
          })
      }
    }
    throw error
  }
  const retained = (key: string) =>
    (!reset.size || !reset.has(key.split('.', 2).join('.'))) &&
    (!spawned.size || !spawned.has(key.split('.')[0])) &&
    ((old.slots.has(key) && layout.slots.has(key)) || (old.stored.has(key) && layout.stored.has(key)))
  const rules = new Set<string>()
  const previous = new Map<string, RuleInfo>()
  for (const row of old.entities) for (const info of row.rules) previous.set(info.id, info)
  for (const rule of layout.entities.flatMap((row) => row.rules)) {
    const before = previous.get(rule.id)
    if (!before || spawned.has(rule.entity)) continue
    const same = (keys: string[], oldKeys: string[]) =>
      keys.length === oldKeys.length &&
      keys.every((key, i) => oldKeys[i] === key && (key === '$time' || retained(key)))
    if (same(rule.reads, before.reads) && same(rule.writes, before.writes)) rules.add(rule.id)
  }
  if (changed) {
    checkArithmetic(old.ir, replacements)
    checkArithmetic(changed, replacements)
    if (rules.size !== previous.size || layout.description.rules.length !== previous.size)
      incompatible(['rules'], 'dependencies')
    for (const rule of layout.description.rules) {
      const before = previous.get(rule.id)!
      if (!sameData(before.emits, rule.emits) || !sameData(before.watches, rule.watches))
        incompatible(rule.path, 'effects')
    }
    // An unused argument can remove a read even though the function is pure.
    if (!sameData(layout.description.nodes, old.description.nodes))
      incompatible(['entities'], 'dependencies')
    if (layout.canonical.length !== old.canonical.length) incompatible(['entities'], 'layout')
    for (const row of old.entities) {
      for (const key of [...row.cells, ...row.stored]) if (!retained(key)) incompatible([key], 'layout')
    }
  }
  return { layout, spawned, despawned, retained, rules, events }
}
