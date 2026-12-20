import { z } from 'zod'
import {
  joint,
  space,
  skeletonResult,
  skeletonSchema,
  type Skeleton,
  type Joint,
} from './core-animation.js'
import { passThrough, readFile } from './contracts.js'
import {
  comparisonInputs,
  readSource,
  source,
  located,
  readOperand,
  type SourceDocument,
} from './input.js'
import { mapSources } from './locations.js'
import { orderedOrigins, orderedParts } from './ordered-parts.js'
import { inputFile, reject, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

const { joints, space: frame } = skeletonSchema.shape
const entry = joints.element
const steps = entry.shape.steps
const moves = orderedParts(steps.element, steps)
const input = z.strictObject({ ...source, passThrough })
const operand = inputFile('Joint, skeleton fragment or nonempty list of either (- for stdin)')
const parts = orderedParts(z.discriminatedUnion('kind', [entry, skeletonSchema]))
const create = input.extend({ unit: frame.shape.unit, with: operand.optional() })
const compose = input.extend({ with: operand })

function contributions(doc: SourceDocument) {
  return parts
    .read(doc)
    .map((part, i) => ({ part, source: doc.diagnose, path: Array.isArray(doc.value) ? [i] : [] }))
}

async function assemble(
  env: Environment,
  args: z.output<typeof create> | z.output<typeof compose>,
  id?: string,
) {
  const files = comparisonInputs(env)
  const first = await readSource(files, args)
  const base = 'unit' in args ? space(id!, args.unit) : first.interpret(skeletonSchema.parse)
  const inputs = 'unit' in args ? contributions(first) : []
  const extra = args.with ? await readOperand(files, args.with, 'with') : undefined
  if (extra) inputs.push(...contributions(extra))
  const diagnose = mapSources(first.diagnose, ([field, index, ...tail]) => {
    if (field === 'parts' && typeof index === 'number') {
      if (index === 0) return { diagnose: first.diagnose, path: tail }
      const from = inputs[index - 1]
      if (from) return { diagnose: from.source, path: [...from.path, ...tail] }
    }
    if (field === 'joints' && index === undefined) {
      const limit = z.toJSONSchema(joints).maxItems
      if (limit === undefined) return
      let n = 'kind' in base ? base.joints.length : 0
      for (const { source, part, path } of inputs) {
        const count = part.kind === 'joint' ? 1 : part.joints.length
        if (n + count > limit)
          return {
            diagnose: source,
            path: part.kind === 'joint' ? path : [...path, 'joints', limit - n],
            ancestor: true,
          }
        n += count
      }
    }
  })
  // The wire schema includes unevaluated measure nodes. The public builder
  // accepts branded measures in TypeScript and checks the wire format itself.
  // Only return a parsed fragment. Compilation later resolves forward parents.
  return located(diagnose, () => {
    const members = inputs.map(({ part }) => part) as (Joint | Skeleton)[]
    const result =
      'kind' in base ? skeletonResult(base as Skeleton, members) : skeletonResult(base, members)
    return skeletonSchema.parse(unwrap<Skeleton>(result))
  })
}
export const skeletonRecipes = [
  operation({
    ...readFile,
    verb: 'create',
    id: 'required',
    identifier: frame.shape.id,
    summary: 'Name a space and assemble joint declarations or fragments before linking',
    args: create,
    result: skeletonSchema,
    run: ({ env, command }, args) => assemble(env, args, command.resource.id),
  }),
  operation({
    ...readFile,
    verb: 'compose',
    summary: 'Append joints or fragments in the same coordinate space',
    args: compose,
    result: skeletonSchema,
    run: ({ env }, args) => assemble(env, args),
  }),
]
export const jointResource: Resource = {
  kind: 'joint',
  aliases: ['joints'],
  identifier: entry.shape.id,
  summary: 'A parent and ordered local transforms in a skeleton fragment',
  schemas: { joint: entry, 'joint-steps': steps, 'skeleton-part': parts.schema },
  async identifiers({ env, file }) {
    if (!file || file === '-') return []
    const doc = await readSource(env, { file })
    return doc.interpret(skeletonSchema.parse).joints.map((row) => row.id)
  },
  operations: [
    operation({
      ...readFile,
      verb: 'get',
      summary: 'List joints in declaration order, allowing unresolved parents',
      args: input,
      result: joints,
      async run({ env }, args) {
        return (await readSource(env, args)).interpret(skeletonSchema.parse).joints
      },
    }),
    operation({
      verb: 'create',
      effect: 'read',
      permissions: ['read'],
      argumentPermissions: { file: ['filesystem'], stdin: ['filesystem'] },
      id: 'required',
      summary: 'Make a joint from a step or ordered steps (default root and no steps)',
      args: input.extend({ parent: entry.shape.id.optional() }),
      result: entry,
      async run({ env, command }, args) {
        const row = joint(command.resource.id!, args.parent ?? null)
        if (!args.file && !args.stdin && !args.inputFormat) return row
        const input = await readSource(env, args)
        return { ...row, steps: moves.read(input) }
      },
    }),
    operation({
      ...readFile,
      verb: 'compose',
      summary: 'Append local transforms to a joint without reordering',
      args: input.extend({ with: inputFile('Step or ordered list of steps (- for stdin)') }),
      result: entry,
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const doc = await readSource(files, args)
        const base = doc.interpret(entry.parse)
        const add = await readOperand(files, args.with, 'with')
        const rest = moves.read(add)
        const diagnose = orderedOrigins('steps', doc, base.steps.length, false, add)
        return located(diagnose, () => entry.parse({ ...base, steps: [...base.steps, ...rest] }))
      },
    }),
    operation({
      ...readFile,
      verb: 'export',
      id: 'required',
      summary: 'Extract a joint or its local transforms from a skeleton fragment',
      args: input.extend({ emit: z.enum(['joint', 'steps']).optional() }),
      result: z.union([entry, steps]),
      async run({ env, command }, args) {
        const doc = await readSource(env, args)
        const body = doc.interpret(skeletonSchema.parse)
        const id = command.resource.id!
        const rows = body.joints.filter((item) => item.id === id)
        if (!rows.length) reject('joint.missing', ['resource', 'id'], '관절 이름을 확인하세요.', { id })
        if (rows.length > 1)
          reject('joint.ambiguous', ['resource', 'id'], '같은 이름의 관절을 한 곳에만 선언하세요.', {
            id,
          })
        return args.emit === 'steps' ? rows[0].steps : rows[0]
      },
    }),
  ],
}
