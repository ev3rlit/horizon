import { eventBatchSchema, type EventMessage } from './batch.js'
import { removeEntities } from './relations.js'
import { placementOf } from './model.js'
import { definitionsOf } from './assembly.js'
import { z } from 'zod'
import { checkGameTree } from './game-tree.js'
import { checkTree, freeze } from '../declarations.js'
import { EngineFault, issue, type SourcePath } from '../result.js'
import {
  id,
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
import { linkGame, type Layout } from './plan.js'
import type { Part } from './dsl.js'

const command = z.discriminatedUnion('kind', [
  eventBatchSchema,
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
export const atRevision = (revision: number): StructuralChange => ({ kind: 'atRevision', revision })
export const requireLink = (id: string, relation: string, to: string): StructuralChange => ({
  kind: 'requireLink',
  id,
  relation,
  to,
})
export const dynamic = (system: System): System => ({ ...system, allowEmpty: true })
export const spawn = (entity: Entity): StructuralChange => ({ kind: 'spawn', entity })
/** Replace one non-numeric field in the same candidate as the other edits. */
export const store = (
  target: StoredChange['target'],
  value: StoredChange['value'],
): StructuralChange => ({ kind: 'store', target, value })
export const despawn = (id: string): StructuralChange => ({ kind: 'despawn', id })
export const attach = (id: string, component: Component): StructuralChange => ({
  kind: 'attach',
  id,
  component,
})
export const detach = (id: string, component: string): StructuralChange => ({
  kind: 'detach',
  id,
  component,
})
export const connect = (id: string, relation: Relation): StructuralChange => ({
  kind: 'connect',
  id,
  relation,
})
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
export const updateLink = (
  id: string,
  relation: string,
  to: string,
  fields: NonNullable<Relation['fields']>,
): StructuralChange => ({ kind: 'updateLink', id, relation, to, fields })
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

/** Assemble a candidate without editing any objects referenced by the live plan.
 * Link once after all changes so both forward references and swaps are possible. */
export function restructure(old: Layout, batch: readonly StructuralChange[], revision: number) {
  const events: EventMessage[] = []
  const definitions = definitionsOf(old.ir)
  const members = new Map<string, Entity>()
  for (const entity of old.ir.entities) members.set(entity.id, entity)
  const spawned = new Set<string>(),
    despawned = new Set<string>(),
    reset = new Set<string>()
  for (const [i, op] of batch.entries()) {
    if (op.kind === 'store') continue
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
      const removed = removeEntities(members, old.relationships.types, id, ['changes', i, 'id'])
      for (const key of removed) if (!spawned.delete(key)) despawned.add(key)
      continue
    }
    if (op.kind === 'attach' || op.kind === 'detach') {
      const name = op.kind === 'attach' ? op.component.id : op.component
      const inherited =
        member.bases?.length &&
        placementOf(new Map(Object.entries(definitions.templates)), member, i).inheritedNames.has(name)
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
  const ir = definitions.build([...members.values()])
  checkGameTree(ir)
  if (ir.entities.some((e) => e.components.length > 128 || (e.relations?.length ?? 0) > 128))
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
  freeze(layout.description)
  const retained = (key: string) =>
    (!reset.size || !reset.has(key.split('.', 2).join('.'))) &&
    (!spawned.size || !spawned.has(key.split('.')[0])) &&
    ((old.slots.has(key) && layout.slots.has(key)) || (old.stored.has(key) && layout.stored.has(key)))
  const rules = new Set<string>()
  const previous = new Map<string, (typeof old.description.rules)[number]>()
  for (const info of old.description.rules) previous.set(info.id, info)
  for (const rule of layout.description.rules) {
    const before = previous.get(rule.id)
    if (!before || spawned.has(rule.entity)) continue
    const same = (keys: string[], oldKeys: string[]) =>
      keys.length === oldKeys.length &&
      keys.every((key, i) => oldKeys[i] === key && (key === '$time' || retained(key)))
    if (same(rule.reads, before.reads) && same(rule.writes, before.writes)) rules.add(rule.id)
  }
  return { layout, spawned, despawned, retained, rules, events }
}
