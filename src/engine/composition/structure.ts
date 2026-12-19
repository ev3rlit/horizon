import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { EngineFault, issue } from '../result.js'
import {
  id,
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
  z.strictObject({ kind: z.literal('spawn'), entity: entitySchema }),
  z.strictObject({ kind: z.literal('despawn'), id }),
  z.strictObject({ kind: z.literal('attach'), id, component }),
  z.strictObject({ kind: z.literal('detach'), id, component: id }),
  z.strictObject({ kind: z.literal('connect'), id, relation: relationship }),
  z.strictObject({ kind: z.literal('disconnect'), id, relation: id }),
])
export const changeSchema = z.array(command).min(1).max(8192)
export type StructuralChange = z.infer<typeof command>
export type EntityHandle = Readonly<{ id: string; generation: number }>
export type EditReport = Readonly<{
  generation: number
  spawned: string[]
  despawned: string[]
  cancelledWaits: number
}>
export const dynamic = (system: System): System => ({ ...system, allowEmpty: true })
export const spawn = (entity: Entity): StructuralChange => ({ kind: 'spawn', entity })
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
export const disconnect = (id: string, relation: string): StructuralChange => ({
  kind: 'disconnect',
  id,
  relation,
})
export function changes(...parts: Part<StructuralChange>[]): readonly StructuralChange[] {
  const batch = parts.flat()
  checkTree(batch)
  return freeze(changeSchema.parse(batch))
}

/** Assemble a candidate without editing any objects referenced by the live plan.
 * Link once after all changes so both forward references and swaps are possible. */
export function restructure(old: Layout, batch: readonly StructuralChange[]) {
  const members = new Map(old.ir.entities.map((e) => [e.id, e]))
  const spawned = new Set<string>(),
    despawned = new Set<string>(),
    reset = new Set<string>()
  for (const [i, op] of batch.entries()) {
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
      members.set(id, op.entity)
      spawned.add(id)
      continue
    }
    const member = members.get(id) ?? conflict('missing', 'id')
    if (op.kind === 'despawn') {
      members.delete(id)
      if (!spawned.delete(id)) despawned.add(id)
      continue
    }
    if (op.kind === 'attach' || op.kind === 'detach') {
      const name = op.kind === 'attach' ? op.component.id : op.component
      const found = member.components.some((c) => c.id === name)
      if (found === (op.kind === 'attach')) conflict(found ? 'duplicate' : 'missing', 'component')
      const components =
        op.kind === 'attach'
          ? [...member.components, op.component]
          : member.components.filter((c) => c.id !== name)
      members.set(id, { ...member, components })
      reset.add(id + '.' + name)
    } else {
      const name = op.kind === 'connect' ? op.relation.id : op.relation
      const links = member.relations ?? []
      const found = links.some((r) => r.id === name)
      if (found === (op.kind === 'connect')) conflict(found ? 'duplicate' : 'missing', 'relation')
      const relations =
        op.kind === 'connect' ? [...links, op.relation] : links.filter((r) => r.id !== name)
      members.set(id, { ...member, relations })
    }
  }
  const ir = { ...old.ir, entities: [...members.values()] }
  checkTree(ir)
  if (
    ir.entities.length > 8192 ||
    ir.entities.some((e) => e.components.length > 128 || (e.relations?.length ?? 0) > 128)
  )
    throw new EngineFault(issue('ecs.capacity', { phase: 'compile', path: ['changes'] }))
  const layout = linkGame(freeze(ir), old.registry)
  freeze(layout.description)
  const retained = (key: string) =>
    !reset.has(key) && !spawned.has(key.split('.')[0]) && old.slots.has(key) && layout.slots.has(key)
  const rules = new Set<string>()
  const previous = new Map(old.description.rules.map((info) => [info.id, info]))
  for (const rule of layout.description.rules) {
    const before = previous.get(rule.id)
    if (!before || spawned.has(rule.entity)) continue
    const same = (keys: string[], oldKeys: string[]) =>
      keys.length === oldKeys.length &&
      keys.every((key, i) => oldKeys[i] === key && (key === '$time' || retained(key)))
    if (same(rule.reads, before.reads) && same(rule.writes, before.writes)) rules.add(rule.id)
  }
  return { layout, spawned, despawned, retained, rules }
}
