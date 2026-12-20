import { z } from 'zod'
import {
  compileRigResult,
  constrainResult,
  constraintSchema,
  projectionSchema,
  reach,
  rigSchema,
  twoBone,
  twoBoneSchema,
  type Rig,
} from './core-animation.js'
import { passThrough, readFile } from './contracts.js'
import { projectConstraint } from './project-constraint.js'
import {
  comparisonInputs,
  located,
  readOperand,
  readSource,
  source,
  type SourceDocument,
} from './input.js'
import { prepareRig } from './rig-source.js'
import { reachTimeline, timelineFile, traceReach } from './rig-trace.js'
import { orderedOrigins, orderedParts } from './ordered-parts.js'
import { reject, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

const input = z.strictObject({ ...source, passThrough })
const { root, hinge, tip, pole } = twoBoneSchema.shape
const [named, vector] = pole.options
const { target, outside } = constraintSchema.shape
const list = rigSchema.shape.constraints.unwrap()
const parts = orderedParts(constraintSchema, list)
const empty = z.tuple([])

function indexOfConstraint(id: string, count: number) {
  const index = Number(id)
  if (index >= count)
    reject('constraint.missing', ['resource', 'id'], '제약의 선언 번호를 확인하세요.', { id, count })
  return index
}

function declarations(doc: SourceDocument) {
  return doc.interpret(rigSchema.parse).constraints ?? []
}

export async function appendConstraints(doc: SourceDocument, env: Environment, file: string) {
  // An empty list exported from an unconstrained rig is an identity. The
  // engine omits the optional field until the first constraint is attached.
  const base = doc.interpret((raw) => unwrap(compileRigResult(raw))).ir
  const extra = await readOperand(env, file, 'with')
  if (empty.safeParse(extra.value).success) return base
  // JSON measures are not branded with the skeleton's distance unit.
  // Pass the parsed wire nodes only to the engine builder and compiler.
  const additions = parts.read(extra) as NonNullable<Rig['constraints']>
  const diagnose = orderedOrigins('constraints', doc, base.constraints?.length ?? 0, false, extra)
  return located(diagnose, () => {
    const updated = unwrap(constrainResult<Rig['skeleton'], Rig['motion']>(base, additions))
    return unwrap(compileRigResult(updated)).ir
  })
}

export const constraintResources: Resource[] = [
  {
    kind: 'two-bone',
    summary: 'An ordered root, hinge and tip with a preferred bend direction',
    schemas: { 'two-bone': twoBoneSchema },
    operations: [
      operation({
        verb: 'create',
        effect: 'read',
        permissions: ['read'],
        summary: 'Describe a two-bone chain in skeleton space',
        args: z.strictObject({
          root,
          hinge,
          tip,
          pole: named.optional(),
          vector: vector.meta({ examples: [[0, 1, 0]] }).optional(),
          passThrough,
        }),
        conditions: [
          { when: 'pole', then: { exclude: ['vector'] }, otherwise: { require: ['vector'] } },
        ],
        result: twoBoneSchema,
        run(_, args) {
          return twoBone(args.root, args.hinge, args.tip, args.pole ?? args.vector!)
        },
      }),
    ],
  },
  {
    kind: 'constraint',
    aliases: ['constraints', 'reach'],
    summary: 'A reach operation targeting another joint of the same rig',
    schemas: {
      constraint: constraintSchema,
      projection: projectionSchema,
      'constraint-timeline': reachTimeline,
      'constraint-part': z.union([parts.schema, empty]),
    },
    identifier: z
      .string()
      .regex(/^(0|[1-9][0-9]*)$/)
      .describe('Zero-based constraint index in the declaration'),
    async identifiers({ file, env }) {
      if (!file || file === '-') return []
      return declarations(await readSource(env, { file })).map((_, i) => String(i))
    },
    operations: [
      operation({
        ...readFile,
        verb: 'create',
        summary: 'Aim the tip of a two-bone chain at a target joint',
        args: input.extend({
          target,
          outside: outside.describe('Policy beyond reach (default reject)').optional(),
        }),
        result: constraintSchema,
        async run({ env }, args) {
          const doc = await readSource(env, args)
          return reach(doc.interpret(twoBoneSchema.parse), args.target, args.outside)
        },
      }),
      projectConstraint,
      operation({
        ...readFile,
        verb: 'trace',
        id: 'required',
        summary:
          'Trace one declared constraint, actual tip and optional contact over an ordered timeline',
        args: input.extend({ timeline: timelineFile }),
        result: reachTimeline,
        async run({ env, command }, args) {
          const files = comparisonInputs(env)
          const linked = await prepareRig(files, args)
          const index = indexOfConstraint(command.resource.id!, linked.plan.ir.constraints?.length ?? 0)
          return traceReach(files, linked, args.timeline, index)
        },
      }),
      operation({
        ...readFile,
        verb: 'get',
        summary: 'List declared constraints before resolving joint references',
        args: input,
        result: z.array(constraintSchema),
        async run({ env }, args) {
          return declarations(await readSource(env, args))
        },
      }),
      operation({
        ...readFile,
        verb: 'export',
        id: 'required',
        summary: 'Extract one constraint, its chain, unprojected reach, surface or clearance',
        args: input.extend({
          emit: z.enum(['constraint', 'chain', 'reach', 'surface', 'clearance']).optional(),
        }),
        result: z.union([
          twoBoneSchema,
          constraintSchema,
          projectionSchema.shape.surface,
          projectionSchema.shape.clearance,
        ]),
        async run({ env, command }, args) {
          const rows = declarations(await readSource(env, args))
          const id = command.resource.id!
          const item = rows[indexOfConstraint(id, rows.length)]
          if (args.emit === 'chain') return item.chain
          if (args.emit === 'reach') return reach(item.chain, item.target, item.outside)
          if (args.emit === 'surface' || args.emit === 'clearance') {
            if (!item.projection)
              reject(
                'constraint.projection',
                ['arguments', 'emit'],
                '이 제약에는 지면 투영이 없습니다.',
                { id },
              )
            return item.projection[args.emit]
          }
          return item
        },
      }),
    ],
  },
]
