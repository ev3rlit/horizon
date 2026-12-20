import { z } from 'zod'
import { passThrough, readFile } from './contracts.js'
import type { SourcePath } from './core.js'
import { activeMember, sourceSpan } from './declaration-edits.js'
import { source, type Source, type SourceDocument } from './input.js'
import { reject, unwrap, type Environment } from './protocol.js'
import { operation, type IdentifierQuery } from './registry.js'

const subject = z.strictObject({ ...source, passThrough })
type Member = Readonly<{ id: string; source: SourcePath }>
type Access<P, T extends z.ZodType> = {
  scope: string
  domain: string
  document: string
  schema: T
  prepare: (env: Environment, args: Source) => Promise<{ doc: SourceDocument; plan: P }>
  active: (plan: P) => readonly Member[]
  projection?: { name: string; schema: z.ZodType; read: (item: z.output<T>) => unknown }
}

// The plan owns the order and surviving source addresses. Never reconstruct
// edit history or traverse the declaration by name.
export function memberAccess<P extends { ir: object }, T extends z.ZodType>(binding: Access<P, T>) {
  const { scope, domain, document, schema, prepare, active, projection } = binding
  function address(plan: P, id: string) {
    const rows = active(plan)
    const index = rows.findIndex((item) => item.id === id)
    if (index < 0)
      reject(
        domain + '.' + scope + '.missing',
        ['resource', 'id'],
        '활성 선언에서 ID를 찾을 수 없습니다.',
        { id, scope },
      )
    return { index, source: rows[index].source }
  }
  return {
    address,
    async identifiers({ env, file }: IdentifierQuery) {
      if (!file || file === '-') return []
      return active((await prepare(env, { file })).plan).map((item) => item.id)
    },
    operations: [
      operation({
        ...readFile,
        verb: 'get',
        summary: 'List the effective ' + scope + ' declarations in playback order',
        args: subject,
        result: z.array(schema),
        async run({ env }, args) {
          const { plan } = await prepare(env, args)
          return active(plan).map((row) => activeMember(schema, plan.ir, row.source))
        },
      }),
      operation({
        ...readFile,
        verb: 'export',
        id: 'required',
        summary: 'Extract one reusable ' + scope + ' from the linked ' + document,
        args: subject.extend(
          projection ? { emit: z.enum(['declaration', projection.name]).optional() } : {},
        ),
        result: projection ? z.union([schema, projection.schema]) : schema,
        async run({ env, command }, args) {
          const { plan } = await prepare(env, args)
          const item = activeMember(schema, plan.ir, address(plan, command.resource.id!).source)
          return projection && 'emit' in args && args.emit === projection.name
            ? projection.read(item)
            : item
        },
      }),
      operation({
        ...readFile,
        verb: 'resolve',
        id: 'required',
        summary: 'Locate the surviving ' + scope + ' declaration in the ' + document + ' text',
        args: subject,
        result: sourceSpan,
        async run({ env, command }, args) {
          const { doc, plan } = await prepare(env, args)
          return unwrap(doc.span(address(plan, command.resource.id!).source))
        },
      }),
    ],
  }
}
