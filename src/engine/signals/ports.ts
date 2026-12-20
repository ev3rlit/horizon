import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { withParts, type ResultPart } from '../composition/parts.js'
import { keyOf } from '../composition/model.js'
import { entitySchema, ruleSchema, type Entity, type PortUse, type Rule } from '../composition/schema.js'
import { checkPort, invalid, matchPort, portClocks } from '../composition/ports.js'
import type { Part } from '../composition/dsl.js'
import type { Result } from '../result.js'
import { inletSchema, signalSchema } from './schema.js'

const terminal = z.discriminatedUnion('kind', [signalSchema, inletSchema])
const terminals = z.strictObject({ ports: z.array(terminal) })
type Terminal = z.input<typeof terminal>
function contract(item: z.output<typeof terminal>, i: number): PortUse {
  if (item.kind === 'signal' && item.steps.length) invalid('signal.transformed', ['ports', i, 'steps'])
  const { ref, range, space, clock } = item.kind === 'signal' ? item.source : item
  return { ref, range, space, clock, direction: item.kind === 'signal' ? 'output' : 'input' }
}

/** A published endpoint belongs to one ECS component, independently of its
 * callers. A transformed signal has no storage of its own to publish. */
export function expose(base: Entity, ...parts: Part<Terminal>[]): Entity {
  checkTree([base, parts])
  const entity = entitySchema.parse(base)
  const { ports } = terminals.parse({ ports: parts.flat() })
  const columns = new Map(entity.components.map((c) => [c.id, c]))
  for (const [i, item] of ports.entries()) {
    const path = ['ports', i]
    const { ref, range, space, clock, direction: access } = contract(item, i)
    const part = columns.get(ref.component)
    if (
      !part ||
      (part.kind === 'data' && part.schema?.type !== 'number' && part.schema?.type !== 'integer') ||
      ref.path ||
      ref.entity !== entity.id
    )
      invalid('signal.reference', [...path, 'ref'], { ref })
    if (part.kind === 'derive' && item.kind === 'inlet')
      invalid('signal.readOnly', [...path, 'ref'], { ref })
    if (part.port) matchPort(part.port, { range, space, clock }, path)
    const direction = part.port && part.port.direction !== access ? 'both' : access
    part.port = { direction, range, space, clock }
  }
  const register = portClocks()
  entity.components.forEach((part, i) => checkPort(part, ['components', i], register))
  return freeze(entity)
}

/** A rule consumes the signature it was compiled against. Keep one
 * requirement per direction/address, even if several bindings read it. */
export function usingPorts(rule: Rule, ports: readonly PortUse[]): Rule {
  if (ports.length === 0) return rule
  const unique = new Map<string, PortUse>()
  for (const [i, port] of [...(rule.ports ?? []), ...ports].entries()) {
    const key = port.direction + ':' + keyOf(port.ref)
    const earlier = unique.get(key)
    if (earlier) matchPort(earlier, port, ['ports', i])
    else unique.set(key, port)
  }
  return { ...rule, ports: [...unique.values()] }
}

export function requiresPorts(base: Rule, ...parts: Part<Terminal>[]): Rule {
  checkTree([base, parts])
  const uses = terminals.parse({ ports: parts.flat() }).ports.map(contract)
  const linked = usingPorts(ruleSchema.parse(base), uses)
  if (linked.ports && linked.ports.length > 64) invalid('signal.capacity', ['ports'])
  return freeze(linked)
}

export function requiresPortsResult(base: Rule | Result<Rule>, ...ports: ResultPart<Terminal>[]) {
  return withParts<Rule | Terminal, Rule>([base, ...ports], ([rule, ...items]) =>
    requiresPorts(rule as Rule, items as Terminal[]),
  )
}

export function exposeResult(base: Entity | Result<Entity>, ...ports: ResultPart<Terminal>[]) {
  return withParts<Entity | Terminal, Entity>([base, ...ports], ([entity, ...items]) =>
    expose(entity as Entity, items as Terminal[]),
  )
}
