import { z } from 'zod'
import {
  burstAt,
  compileVfxSequenceResult,
  emissionSchema,
  onContact,
  space,
  replaceSequenceEffect,
  vfx,
  vfxSequence,
  vfxSequenceResult,
  vfxSequenceSchema,
  type Vfx,
  type VfxSequence,
} from './core-vfx.js'
import { receipt } from './domains.js'
import { passThrough, readFile } from './contracts.js'
import {
  comparisonInputs,
  located,
  readOperand,
  readSource,
  source,
  type SourceDocument,
} from './input.js'
import { overlaidSource } from './locations.js'
import { orderedOrigins, orderedParts } from './ordered-parts.js'
import { elapsed, entityId } from './program.js'
import { inputFile, reject, text, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'
import { prepareEffect, prepareSequence, visualTime } from './vfx-plan.js'

const subject = z.strictObject({ ...source, passThrough })
const { bursts } = vfxSequenceSchema.shape
const burst = bursts.element
const entries = orderedParts(burst, bursts)
const operand = inputFile('One burst or an ordered burst list (- for stdin)')
const time = text.describe('Absolute time from the start of the recording')

async function assemble(
  env: Environment,
  doc: SourceDocument,
  base: Vfx | VfxSequence,
  withFile?: string,
  effectDoc?: SourceDocument,
) {
  const count = base.kind === 'vfx' ? 0 : base.bursts.length
  const extra = withFile ? await readOperand(env, withFile, 'with') : undefined
  const additions = extra ? entries.read(extra) : []
  const fromEffect = overlaidSource(doc.diagnose, ['effect'], effectDoc?.diagnose)
  const diagnose = orderedOrigins('bursts', doc, count, false, extra, fromEffect)
  return located(diagnose, () => {
    const value = unwrap(vfxSequenceResult(base, additions))
    return unwrap(compileVfxSequenceResult(value)).ir
  })
}
export const sequenceRecipes = [
  operation({
    ...readFile,
    verb: 'create',
    summary: 'Attach a burst or ordered burst list to a compiled effect',
    args: subject.extend({ with: operand.optional() }),
    result: vfxSequenceSchema,
    async run({ env }, args) {
      const files = comparisonInputs(env)
      const { plan, doc } = await prepareEffect(files, args)
      return assemble(files, doc, plan.ir, args.with, doc)
    },
  }),
  operation({
    ...readFile,
    verb: 'compose',
    summary: 'Append occurrences or replace the shared effect and check the whole recording',
    args: subject.extend({
      with: operand.optional(),
      effect: inputFile('Replacement effect (- for stdin)').optional(),
    }),
    conditions: [{ when: 'effect', otherwise: { require: ['with'] } }],
    result: vfxSequenceSchema,
    async run({ env }, args) {
      const files = comparisonInputs(env)
      const { plan, doc } = await prepareSequence(files, args)
      const extra = args.effect ? await readOperand(files, args.effect, 'effect') : undefined
      const tape = extra ? extra.interpret((raw) => replaceSequenceEffect(plan.ir, raw)) : plan.ir
      return assemble(files, doc, tape, args.with, extra)
    },
  }),
  operation({
    ...readFile,
    verb: 'branch',
    summary: 'Keep all bursts through the given time and replace the future with optional new bursts',
    args: subject.extend({ at: time, with: operand.optional() }),
    result: vfxSequenceSchema,
    async run({ env }, args) {
      const files = comparisonInputs(env)
      const time = visualTime(args.at)
      const { plan, doc } = await prepareSequence(files, args)
      // The engine decides the inclusive prefix, including rounding and
      // ties. Use its retained count to project errors into the new input.
      const retained = unwrap(plan.branch(time))
      if (!args.with) return retained.ir
      const extra = await readOperand(files, args.with, 'with')
      const additions = entries.read(extra)
      const diagnose = orderedOrigins('bursts', doc, retained.ir.bursts.length, false, extra)
      return located(diagnose, () => unwrap(retained.branch(time, additions)).ir)
    },
  }),
]
export const burstResource: Resource = {
  kind: 'burst',
  aliases: ['bursts'],
  summary: 'A single emission scheduled on the effect timeline',
  schemas: { burst, 'burst-list': entries.schema },
  identifier: z
    .string()
    .regex(/^(0|[1-9][0-9]*)$/)
    .describe('Zero-based occurrence index'),
  async identifiers({ env, file }) {
    if (!file || file === '-') return []
    return (await prepareSequence(env, { file })).plan.ir.bursts.map((_, index) => String(index))
  },
  operations: [
    operation({
      ...readFile,
      verb: 'create',
      summary: 'Schedule an emission at an absolute time, checking its normal and timing precision',
      args: subject.extend({ at: time }),
      result: burst,
      async run({ env }, args) {
        const at = elapsed(args.at)
        const doc = await readSource(env, args)
        const input = doc.interpret(emissionSchema.parse)
        const value = burstAt(at, input)
        const diagnose = overlaidSource(doc.diagnose, ['bursts', 0, 'input'], doc.diagnose)
        // Even the empty effect uses the public sequence clock and validator.
        return located(
          (error) => (error.path[2] === 'input' ? diagnose(error) : []),
          () => {
            const plan = unwrap(compileVfxSequenceResult(vfxSequence(vfx('Empty'), value)))
            return plan.ir.bursts[0]
          },
        )
      },
    }),
    operation({
      ...readFile,
      verb: 'query',
      summary: 'Schedule matching outputs at the contact point of one successful domain command',
      args: subject.extend({
        output: entityId.describe('Output emitted by the contacted entity'),
        space: emissionSchema.shape.space.shape.id,
        seed: emissionSchema.shape.seed,
      }),
      result: z.array(burst),
      async run({ env }, args) {
        const project = onContact(args.output, space(args.space, 'm'), args.seed)
        return (await readSource(env, args)).interpret((raw) => unwrap(project(receipt.parse(raw))))
      },
    }),
    operation({
      ...readFile,
      verb: 'get',
      summary: 'List all scheduled bursts, including those not visible at the current time',
      args: subject,
      result: bursts,
      async run({ env }, args) {
        return (await prepareSequence(env, args)).plan.ir.bursts
      },
    }),
    operation({
      ...readFile,
      verb: 'export',
      id: 'required',
      summary: 'Extract a burst by index or reuse just its original emission',
      args: subject.extend({ emit: z.enum(['burst', 'input']).optional() }),
      result: z.union([burst, emissionSchema]),
      async run({ env, command }, args) {
        const { plan } = await prepareSequence(env, args)
        const id = command.resource.id!
        const entry = plan.ir.bursts[Number(id)]
        if (!entry)
          reject('burst.missing', ['resource', 'id'], '발생 기록의 인덱스를 확인하세요.', {
            id,
            count: plan.ir.bursts.length,
          })
        return args.emit === 'input' ? entry.input : entry
      },
    }),
  ],
}
