import { z } from 'zod'
import { measureResult, measureSchema } from './core.js'
import { blendTreeSchema, clipSchema, compileBlendTreeResult } from './core-animation.js'
import { prepareClip } from './clip-authoring.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, located, readOperand, readSource, source, type Source } from './input.js'
import { orderedOrigins, orderedParts } from './ordered-parts.js'
import { inputFile, reject, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

const { kind, unit, version, stops } = blendTreeSchema.shape
const stop = stops.element
const parts = orderedParts(stop)
const input = z.strictObject({ ...source, passThrough })

export async function prepareTree(env: Environment, args: Source) {
  const doc = await readSource(env, args)
  return doc.interpret((value) => unwrap(compileBlendTreeResult(value)))
}

export const blendStops: Resource = {
  kind: 'blend-stop',
  aliases: ['blend-stops'],
  identifier: z
    .string()
    .regex(/^(0|[1-9][0-9]*)$/)
    .describe('Zero-based driver stop index'),
  summary: 'A driver measurement paired with one animation clip',
  schemas: { 'blend-stop': stop, 'blend-stops': parts.schema },
  async identifiers({ env, file }) {
    if (!file) return []
    return (await prepareTree(env, { file })).ir.stops.map((_, index) => String(index))
  },
  operations: [
    operation({
      ...readFile,
      verb: 'create',
      summary: 'Pair a checked clip with its original driver expression',
      args: input.extend({ measure: inputFile('Driver measurement or expression (- for stdin)') }),
      result: stop,
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const clip = await prepareClip(files, args)
        const doc = await readOperand(files, args.measure, 'measure')
        doc.interpret((value) => unwrap(measureResult(value)))
        return stop.parse({ kind: stop.shape.kind.value, at: doc.value, clip: clip.ir })
      },
    }),
    operation({
      ...readFile,
      verb: 'export',
      id: 'required',
      summary: 'Read a checked stop or extract its original clip or measurement',
      args: input.extend({ emit: z.enum(['stop', 'clip', 'measure']).optional() }),
      result: z.union([stop, clipSchema, measureSchema]),
      async run({ env, command }, args) {
        const { ir } = await prepareTree(env, args)
        const id = command.resource.id!
        const item = ir.stops[Number(id)]
        if (!item)
          reject('blend-stop.missing', ['resource', 'id'], '기준점 번호를 확인하세요.', {
            id,
            count: ir.stops.length,
          })
        return args.emit === 'clip' ? item.clip : args.emit === 'measure' ? item.at : item
      },
    }),
  ],
}

const extra = inputFile('Stop or ordered list of stops to append (- for stdin)')
const create = input.extend({ unit, with: extra.optional() })
const compose = input.extend({ with: extra })
async function assemble(env: Environment, args: z.output<typeof create> | z.output<typeof compose>) {
  const files = comparisonInputs(env)
  const base = await readSource(files, args)
  const first =
    'unit' in args
      ? { kind: kind.value, version: version.value, unit: args.unit, stops: parts.read(base) }
      : base.interpret(blendTreeSchema.parse)
  const more = args.with ? await readOperand(files, args.with, 'with') : undefined
  const data = more ? { ...first, stops: [...first.stops, ...parts.read(more)] } : first
  const diagnose = orderedOrigins('stops', base, first.stops.length, 'unit' in args, more)
  return located(diagnose, () => unwrap(compileBlendTreeResult(data)).ir)
}

export const treeRecipes = [
  operation({
    ...readFile,
    verb: 'create',
    summary: 'Link at least two ordered stops on a measured axis',
    args: create,
    result: blendTreeSchema,
    run: ({ env }, args) => assemble(env, args),
  }),
  operation({
    ...readFile,
    verb: 'compose',
    summary: 'Append stops while keeping the initial channel order and unit contract',
    args: compose,
    result: blendTreeSchema,
    run: ({ env }, args) => assemble(env, args),
  }),
]
