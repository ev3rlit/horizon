import { z } from 'zod'
import { changeSchema, gameSchema, type GamePlan } from './core.js'
import { changes, connect, disconnect, updateLink } from './core-changes.js'
import { relation, relationType, relationTypeSchema as declaration } from './core-queries.js'
import { passThrough } from './contracts.js'
import { identifiers, inspect, list, page, slice, view } from './members.js'
import { author, entityId } from './program.js'
import { reject } from './protocol.js'
import { operation, type Resource } from './registry.js'
import { edge } from './related.js'

const link = gameSchema.shape.entities.element.shape.relations.unwrap().element
const {
  id,
  from,
  to,
  inverse,
  incoming,
  outgoing,
  owned,
  fields,
  unique,
  constraints,
  onSourceDelete,
  onTargetDelete,
} = declaration.shape
const roleNames = ({ ir, graph }: GamePlan) => [
  ...new Set([
    ...(ir.relationTypes ?? []).map((type) => type.id),
    ...graph.relations.map((row) => row.relation),
  ]),
]
const entities = identifiers((plan) => plan.ir.entities.map((row) => row.id))
const names = identifiers(roleNames)
const endpoints = {
  from: entityId.describe('Source entity ID'),
  to: link.shape.to.describe('Target entity ID'),
}
const recipe = { id: 'required', effect: 'read', permissions: ['read'] } as const
const create = { ...recipe, verb: 'create' } as const
const linkFields = link.shape.fields.describe('JSON object of link field values')

export const relationResources: Resource[] = [
  {
    kind: 'relation-type',
    aliases: ['relation-types'],
    identifier: id,
    identifiers: identifiers((plan) => plan.ir.relationTypes?.map((type) => type.id) ?? []),
    summary: 'A named relation with endpoint requirements, cardinality and link constraints',
    schemas: { 'relation-type': declaration },
    operations: [
      operation({
        ...create,
        summary: 'Declare a directed role and its optional inverse, metadata and deletion policies',
        args: z.strictObject({
          from: from.describe('JSON array of components required on the source'),
          to: to.describe('JSON array of components required on the target'),
          inverse: inverse.describe('Name of the inverse role'),
          incoming: incoming.describe('JSON bounds per target, e.g. {"max":1}'),
          outgoing: outgoing.describe('JSON bounds per source'),
          owned: owned.describe('Enforce exclusive ownership'),
          fields: fields.describe('JSON object of link field types'),
          unique: unique.describe('JSON array of unique key tuples'),
          constraints: constraints.describe('JSON array of requires, allows and excludes rules'),
          onSourceDelete,
          onTargetDelete,
          passThrough,
        }),
        result: declaration,
        run({ command }, { from, to, passThrough: _, ...options }) {
          return relationType(command.resource.id!, from, to, options)
        },
      }),
      operation({
        ...view,
        verb: 'get',
        summary: 'List the relation types declared by the linked game',
        args: list.omit({ entity: true }),
        result: page(declaration),
        async run(call, args) {
          const { plan, ...session } = await inspect(call, args)
          return { ...slice(plan.ir.relationTypes ?? [], args), ...session }
        },
      }),
      operation({
        ...view,
        verb: 'export',
        id: 'required',
        summary: 'Return a reusable relation type by its forward name',
        args: z.strictObject({ ...author, passThrough }),
        result: declaration,
        async run(call, args) {
          const { plan } = await inspect(call, args)
          const id = call.command.resource.id!
          const value = plan.ir.relationTypes?.find((item) => item.id === id)
          if (!value)
            reject('relation.missing', ['resource', 'id'], '해당 이름의 관계 타입이 없습니다.', { id })
          return value
        },
      }),
    ],
  },
  {
    kind: 'relation',
    aliases: ['relations'],
    identifier: link.shape.id,
    identifiers: names,
    suggestions: { from: entities, to: entities, relation: names },
    summary: 'Directed links placed on an entity',
    schemas: { relation: link },
    operations: [
      operation({
        ...create,
        summary: 'Declare a forward link to place on a source entity',
        args: z.strictObject({
          to: endpoints.to,
          fields: linkFields,
          passThrough,
        }),
        result: link,
        run({ command }, { to, fields }) {
          return relation(command.resource.id!, to, fields)
        },
      }),
      // These operations build a batch. Only apply changes can publish it.
      operation({
        ...recipe,
        verb: 'connect',
        summary: 'Prepare a change that adds a directed link',
        args: z.strictObject({ ...endpoints, fields: linkFields, passThrough }),
        result: changeSchema,
        run({ command }, { from, to, fields }) {
          return changes(connect(from, relation(command.resource.id!, to, fields)))
        },
      }),
      operation({
        ...recipe,
        verb: 'disconnect',
        summary:
          'Prepare a change that removes one link, omitting the target only for an unambiguous role',
        args: z.strictObject({
          from: endpoints.from,
          to: endpoints.to.optional(),
          ifPresent: z.boolean().describe('Allow a missing link').optional(),
          passThrough,
        }),
        result: changeSchema,
        run({ command }, { from, to, ifPresent }) {
          return changes(disconnect(from, command.resource.id!, to, ifPresent))
        },
      }),
      operation({
        ...recipe,
        verb: 'patch',
        summary: 'Prepare a change that updates only the supplied link fields',
        args: z.strictObject({
          ...endpoints,
          fields: linkFields.unwrap().describe('JSON object of changed link fields'),
          passThrough,
        }),
        result: changeSchema,
        run({ command }, { from, to, fields }) {
          return changes(updateLink(from, command.resource.id!, to, fields))
        },
      }),
      operation({
        ...view,
        verb: 'get',
        summary: 'List linked edges with effective fields and declaration paths',
        args: list.omit({ entity: true }).extend({
          from: endpoints.from.optional(),
          to: endpoints.to.optional(),
          relation: link.shape.id.describe('Forward role name').optional(),
        }),
        result: page(edge),
        async run(call, args) {
          const { plan, ...session } = await inspect(call, args)
          const { from, to, relation } = args
          for (const key of ['from', 'to'] as const) {
            const id = args[key]
            if (id && !plan.ir.entities.some((row) => row.id === id))
              reject('entity.missing', ['arguments', key], '게임에 이 엔티티가 없습니다.', { id })
          }
          if (relation && !roleNames(plan).includes(relation))
            reject('relation.missing', ['arguments', 'relation'], '정방향 관계가 없습니다.', {
              relation,
            })
          const rows = plan.graph.relations.filter(
            (row) =>
              (!from || row.from === from) &&
              (!to || row.to === to) &&
              (!relation || row.relation === relation),
          )
          return { ...slice(rows, args), ...session }
        },
      }),
      operation({
        ...view,
        verb: 'export',
        id: 'required',
        summary: 'Return a placed link without materializing field defaults',
        args: z.strictObject({ ...author, ...endpoints, passThrough }),
        result: link,
        async run(call, args) {
          const { plan } = await inspect(call, args)
          const id = call.command.resource.id!
          const { from, to } = args
          const value = plan.ir.entities
            .find((row) => row.id === from)
            ?.relations?.find((item) => item.id === id && item.to === to)
          if (!value)
            reject('relation.missing', ['resource', 'id'], '두 엔티티 사이에 해당 관계가 없습니다.', {
              id,
              from,
              to,
            })
          return value
        },
      }),
    ],
  },
]
