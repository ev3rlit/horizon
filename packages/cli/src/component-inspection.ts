import { z } from 'zod'
import {
  componentsOf,
  gameSchema,
  initialChangeSchema,
  signalKeySchema,
  valueTypeSchema,
  type GamePlan,
  type Simulation,
} from './core.js'
import { inspectSubject } from './checkpoints.js'
import { fieldRef } from './field-address.js'
import { sessionRef } from './journal.js'
import { declaredColumn } from './linked-entity.js'
import { locationSchema } from './locations.js'
import { atOrTick, entityId, eventFields, exactPlay, requireEntity, tick } from './program.js'
import { reject } from './protocol.js'
import { operation } from './registry.js'

const path = locationSchema.shape.path
export const fieldSource = z.strictObject({
  ref: initialChangeSchema.shape.target,
  definition: path,
  placement: path,
  bases: z.array(entityId),
  inputs: z.array(path),
})
const field = fieldSource.extend({
  schema: valueTypeSchema,
  initial: z.json().optional(),
  value: z.json().optional(),
})
function name({ ref }: ReturnType<Simulation['fields']>[number]) {
  return [ref.entity, ref.component, ...(ref.path ?? [])].join('.')
}

export function fieldNames(plan: GamePlan) {
  return plan.ir.entities.flatMap((entity) => plan.fields(entity.id).map(name))
}

export const inspectComponent = operation({
  verb: 'inspect',
  id: 'required',
  identifier: signalKeySchema,
  session: 'optional',
  effect: 'read',
  permissions: ['read', 'filesystem', 'execute'],
  summary: 'Inspect a component or one field with its linked origins, initial and live values',
  args: z.strictObject(exactPlay),
  conditions: [atOrTick],
  result: z.strictObject({
    kind: z.literal('component'),
    id: signalKeySchema,
    spec: gameSchema.shape.entities.element.shape.components.element,
    time: z.number(),
    tick,
    fields: z.array(field),
    session: sessionRef.optional(),
    ...eventFields,
  }),
  run(call, args) {
    const id = call.command.resource.id!
    const { entity, component, path: tokens = [] } = fieldRef(id)
    return inspectSubject(call, args, entity, (model) => {
      const placement = requireEntity(model.ir, entity)
      const column = componentsOf(model.ir, placement).find((item) => item.id === component)
      const selected = model
        .fields(entity)
        .filter((item) => item.ref.component === component && (!tokens.length || name(item) === id))
      // Tags have a declaration, but no value to read. An optional leaf
      // still has a description when its initial and live values are absent.
      if (!column || (tokens.length && !selected.length))
        reject('component.missing', ['resource', 'id'], '엔티티, 컴포넌트와 필드 경로를 확인하세요.', {
          id,
        })
      const spec = declaredColumn(model.ir, column)
      return (run) => ({
        kind: 'component',
        id,
        spec,
        time: run.time,
        tick: run.tick,
        fields: selected.map((item) => {
          const value = run.value(item.ref)
          return { ...item, ...(value !== undefined && { value }) }
        }),
      })
    })
  },
})
