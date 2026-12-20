import { z } from 'zod'
import { ref, signalSchema, unitSchema, type GamePlan } from './core.js'
import { inlet, inletSchema, portSchema, portUseSchema, signal } from './core-signals.js'
import { passThrough } from './contracts.js'
import { composePort, connectPort, transformSchemas } from './connection.js'
import { locationSchema } from './locations.js'
import { context, identifiers, inspect, list, page, ruleAt, slice, view } from './members.js'
import { author, entityId } from './program.js'
import { createPort, attachPort, terminalSchemas } from './port-authoring.js'
import { reject } from './protocol.js'
import { operation, type Resource } from './registry.js'

const row = z.strictObject({
  id: z.string(),
  entity: entityId,
  component: entityId,
  path: locationSchema.shape.path,
  contract: portSchema,
})
const catalog = list.extend({
  direction: portSchema.shape.direction
    .describe('Required direction (input and output also match both)')
    .optional(),
  unit: unitSchema.describe('Published unit').optional(),
})

// These addresses refer to the linked IR. Plain columns are intentionally
// absent, even when another declaration happens to read or write them.
function* ports(plan: GamePlan, { entity, direction, unit }: z.output<typeof catalog> = {}) {
  for (const [i, owner] of plan.ir.entities.entries()) {
    if (entity && entity !== owner.id) continue
    for (const [j, { id, port }] of owner.components.entries()) {
      if (!port || (unit && port.range.unit !== unit)) continue
      if (direction && port.direction !== 'both' && direction !== port.direction) continue
      yield {
        id: owner.id + '.' + id,
        entity: owner.id,
        component: id,
        path: ['entities', i, 'components', j, 'port'],
        contract: port,
      }
    }
  }
}
function findPort(plan: GamePlan, id: string) {
  for (const port of ports(plan)) if (port.id === id) return port
  reject('port.missing', ['resource', 'id'], '이 주소에는 공개된 포트가 없습니다.', { id })
}
function* uses(plan: GamePlan, id: string) {
  for (const { id: rule, path } of plan.graph.rules) {
    const required = ruleAt(plan, path)?.ports
    if (!required) continue
    for (const [i, { ref, direction }] of required.entries()) {
      if (ref.entity + '.' + ref.component === id) yield { rule, path: [...path, 'ports', i], direction }
    }
  }
}

export const portResource: Resource = {
  kind: 'port',
  aliases: ['ports'],
  summary: 'Published component ports and the rules that require them',
  schemas: { port: portSchema, 'port-use': portUseSchema, ...terminalSchemas, ...transformSchemas },
  identifiers: identifiers((plan) => Array.from(ports(plan), (row) => row.id)),
  operations: [
    createPort,
    attachPort,
    composePort,
    connectPort,
    operation({
      ...view,
      verb: 'get',
      summary: 'List published ports by entity, direction or unit',
      args: catalog,
      result: page(row),
      async run(call, args) {
        const { plan, ...session } = await inspect(call, args)
        return { ...slice(ports(plan, args), args), ...session }
      },
    }),
    operation({
      ...view,
      verb: 'inspect',
      id: 'required',
      summary: 'Inspect one contract and the bound rules that require it',
      args: list.omit({ entity: true }),
      result: row.extend({
        ...context,
        matched: z.int().nonnegative(),
        uses: z.array(
          z.strictObject({
            rule: z.string(),
            path: locationSchema.shape.path,
            direction: portUseSchema.shape.direction,
          }),
        ),
      }),
      async run(call, args) {
        const { plan, ...session } = await inspect(call, args)
        const port = findPort(plan, call.command.resource.id!)
        const { matched, items } = slice(uses(plan, port.id), args)
        return { ...port, matched, uses: items, ...session }
      },
    }),
    operation({
      ...view,
      verb: 'export',
      id: 'required',
      summary: 'Return the original contract or a direction-specific signal or inlet',
      args: z.strictObject({
        ...author,
        emit: z.enum(['contract', 'signal', 'inlet']).optional(),
        passThrough,
      }),
      result: z.union([portSchema, signalSchema, inletSchema]),
      async run(call, args) {
        const { plan } = await inspect(call, args)
        const { id, entity, component, contract } = findPort(plan, call.command.resource.id!)
        if (!args.emit || args.emit === 'contract') return contract
        const { range, space, clock, direction } = contract
        const address = ref(entity, component)
        if (args.emit === 'signal' && direction !== 'input') return signal(address, range, clock, space)
        if (args.emit === 'inlet' && direction !== 'output' && typeof clock !== 'string')
          return inlet(address, range, clock, space)
        reject('port.direction', ['arguments', 'emit'], '포트가 지원하는 입출력 방향을 확인하세요.', {
          id,
          direction,
          emit: args.emit,
        })
      },
    }),
  ],
}
