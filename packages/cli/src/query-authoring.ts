import { z } from 'zod'
import { matching } from './core.js'
import { namedQuery, namedQuerySchema as declaration, refine } from './core-queries.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, readOperand, readSource, source, type SourceDocument } from './input.js'
import { identifiers, inspect, list, page, slice, view } from './members.js'
import { author } from './program.js'
import { inputFile, reject } from './protocol.js'
import { operation, type Resource } from './registry.js'

const { id, where, requires, include, traverse, within, orderBy, limit } = declaration.shape
const terms = declaration.omit({ kind: true, id: true }).extend({
  requires: requires.or(z.tuple([])).optional(),
})

// The result name belongs to the command. Only the query terms are
// inherited from a complete operand. refine() combines them in the engine.
function additions(doc: SourceDocument) {
  return doc.interpret((raw) => {
    if (raw && typeof raw === 'object' && 'kind' in raw) {
      const { kind: _, id: __, ...options } = declaration.parse(raw)
      return options
    }
    return terms.parse(raw)
  })
}

export const queries: Resource = {
  kind: 'query',
  aliases: ['queries'],
  summary: 'Named entity queries linked into a game',
  identifier: id,
  identifiers: identifiers((plan) => plan.ir.queries?.map((q) => q.id) ?? []),
  schemas: { 'named-query': declaration, 'query-terms': z.union([declaration, terms]) },
  operations: [
    operation({
      verb: 'create',
      id: 'required',
      effect: 'read',
      permissions: ['read'],
      argumentPermissions: { predicate: ['filesystem'] },
      summary: 'Select entities by components, predicate, traversal and spatial bounds',
      args: z.strictObject({
        requires: requires.describe('JSON array of required component IDs'),
        predicate: inputFile('Predicate relative to each match (- for stdin)').optional(),
        include: include.describe('JSON array of relation roles to include'),
        traverse: traverse.describe('Starting entity and role for traversal'),
        within: within.describe('Field coordinates, center, radius, unit and space'),
        orderBy: orderBy.describe('Ordered expressions and asc/desc directions'),
        limit: limit.describe('Maximum number of selected entities'),
        passThrough,
      }),
      result: declaration,
      async run({ env, command }, { requires, predicate, passThrough: _, ...options }) {
        const filter = predicate
          ? (await readOperand(env, predicate, 'predicate')).interpret(where.unwrap().parse)
          : undefined
        return namedQuery(command.resource.id!, matching(...requires), {
          ...options,
          ...(filter && { where: filter }),
        })
      },
    }),
    operation({
      ...readFile,
      verb: 'compose',
      id: 'required',
      summary: 'Refine a named query, joining requirements, predicates and included roles',
      args: z.strictObject({
        ...source,
        with: inputFile('Another named query or query terms (- for stdin)'),
        passThrough,
      }),
      result: declaration,
      async run({ env, command }, args) {
        const files = comparisonInputs(env)
        const base = (await readSource(files, args)).interpret(declaration.parse)
        const extra = await readOperand(files, args.with, 'with')
        const { requires = [], ...options } = additions(extra)
        // Both operands can fit individually and exceed the limit together.
        return extra.interpret(() =>
          declaration.parse(refine(base, command.resource.id!, matching(...requires), options)),
        )
      },
    }),
    operation({
      ...view,
      verb: 'get',
      summary: 'List linked query declarations in game order',
      args: list.omit({ entity: true }),
      result: page(declaration),
      async run(call, args) {
        const { plan, ...session } = await inspect(call, args)
        return { ...slice(plan.ir.queries ?? [], args), ...session }
      },
    }),
    operation({
      ...view,
      verb: 'export',
      id: 'required',
      summary: 'Return a reusable named query declaration',
      args: z.strictObject({ ...author, passThrough }),
      result: declaration,
      async run(call, args) {
        const { plan } = await inspect(call, args)
        const id = call.command.resource.id!
        const match = plan.ir.queries?.find((q) => q.id === id)
        if (!match)
          reject('query.missing', ['resource', 'id'], '게임에 이 이름의 질의가 없습니다.', { id })
        return match
      },
    }),
  ],
}
