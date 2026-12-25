/**
 * Receive and emit events inside a world, route them between worlds and post them from outside.
 * @module
 */
import type { ref as entityRef } from './entity.js'
import type { EventValue } from '../composition/schema.js'
import * as dsl from '../composition/dsl.js'
import { builder, check, data } from './data.js'
import { bindingSchema, toSchema, type Binding, type WorldRef } from './schema.js'

export const received = builder(dsl.event)
export const emit = builder(dsl.emit)
export const value = builder(dsl.payload)
export const field = builder(dsl.field)
export const targeted = builder(dsl.targeted)
export const from = (world: WorldRef, output: string) => data({ kind: 'event.from', world, output })

const destination = toSchema.pick({ field: true, target: true })
const mapping = bindingSchema.pick({ scale: true, offset: true, min: true, max: true, integer: true })
export function to(
  world: WorldRef,
  event: string,
  options: Pick<Binding['to'], 'field' | 'target'> = {},
) {
  check(options)
  return data({ kind: 'event.to', world, event, ...destination.parse(options) })
}
export function route(
  id: string,
  from: Binding['from'],
  to: Binding['to'],
  options: Pick<Binding, 'scale' | 'offset' | 'min' | 'max' | 'integer'> = {},
): Binding {
  check(options)
  return data({ kind: 'event.route', id, from, to, ...mapping.parse(options) })
}
export function post(
  target: WorldRef,
  event: string,
  value: EventValue = 1,
  entity?: string | ReturnType<typeof entityRef>,
) {
  if (entity !== undefined) check(entity)
  if (
    entity !== undefined &&
    typeof entity !== 'string' &&
    (entity.kind !== 'ref' || entity.target !== 'entity')
  )
    throw new TypeError('Expected an entity reference')
  return data({
    kind: 'operation',
    op: 'event.post',
    target,
    event,
    value,
    ...(entity !== undefined && { entity: typeof entity === 'string' ? entity : entity.id }),
  })
}
