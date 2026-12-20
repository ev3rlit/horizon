import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { withParts, type ResultPart } from '../composition/parts.js'
import { entitySchema, type Entity } from '../composition/schema.js'
import { checkPort, invalid, matchPort, portClocks } from '../composition/ports.js'
import type { Part } from '../composition/dsl.js'
import type { Result } from '../result.js'
import { inletSchema, signalSchema } from './schema.js'

const terminal = z.discriminatedUnion('kind', [signalSchema, inletSchema])
type Terminal = z.input<typeof terminal>

/** A published endpoint belongs to one ECS component, independently of its
 * callers. A transformed signal has no storage of its own to publish. */
export function expose(base: Entity, ...parts: Part<Terminal>[]): Entity {
  checkTree([base, parts])
  const { entity, ports } = z
    .strictObject({
      entity: entitySchema,
      ports: z.array(terminal),
    })
    .parse({ entity: base, ports: parts.flat() })
  const columns = new Map(entity.components.map((c) => [c.id, c]))
  for (const [i, item] of ports.entries()) {
    const path = ['ports', i]
    if (item.kind === 'signal' && item.steps.length) invalid('signal.transformed', [...path, 'steps'])
    const { ref, range, space, clock } = item.kind === 'signal' ? item.source : item
    const part = columns.get(ref.component)
    if (!part || ref.entity !== entity.id) invalid('signal.reference', [...path, 'ref'], { ref })
    if (part.kind === 'derive' && item.kind === 'inlet')
      invalid('signal.readOnly', [...path, 'ref'], { ref })
    const access = item.kind === 'signal' ? 'output' : 'input'
    if (part.port) matchPort(part.port, { range, space, clock }, path)
    const direction = part.port && part.port.direction !== access ? 'both' : access
    part.port = { direction, range, space, clock }
  }
  const register = portClocks()
  entity.components.forEach((part, i) => checkPort(part, ['components', i], register))
  return freeze(entity)
}

export function exposeResult(base: Entity | Result<Entity>, ...ports: ResultPart<Terminal>[]) {
  return withParts<Entity | Terminal, Entity>([base, ...ports], ([entity, ...items]) =>
    expose(entity as Entity, items as Terminal[]),
  )
}
