import { z } from 'zod'
import { signalSchema, signalsSchema } from './core.js'
import { inletSchema } from './core-signals.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, readOperand, readSource, source, type SourceDocument } from './input.js'
import { ranges } from './measures.js'
import { inputFile } from './protocol.js'
import { operation } from './registry.js'

const step = signalSchema.shape.steps.element
const steps = z.array(step)
const binding = signalsSchema.shape.bindings.element
export const transformSchemas = {
  'signal-step': step,
  'signal-steps': z.union([step, signalSchema.shape.steps]),
}

// JSON input cannot carry the type-level output of a transformed signal.
// Construct data using the public schemas. The linker infers its actual unit,
// space, range and clock when the game and all other writes are known.
export function appendSignal(signal: z.output<typeof signalSchema>, additions: z.output<typeof steps>) {
  return { ...signal, steps: [...signal.steps, ...additions] }
}
export function extendSignal(doc: SourceDocument) {
  const signal = doc.interpret(signalSchema.parse)
  return (additions: z.output<typeof steps>) =>
    doc.interpret(() => signalSchema.parse(appendSignal(signal, additions)))
}

export function portBinding(
  signal: z.output<typeof signalSchema>,
  target: z.output<typeof inletSchema>,
  sample?: boolean,
  remap?: z.output<typeof ranges>,
): z.output<typeof binding> {
  const extra: z.output<typeof steps> = []
  if (sample) extra.push({ kind: 'sample', clock: target.clock })
  if (remap) extra.push({ kind: 'remap', ...remap })
  return { kind: 'bind', target, signal: appendSignal(signal, extra) }
}

export const composePort = operation({
  ...readFile,
  verb: 'compose',
  summary: 'Append signal steps or blend with a second signal using a normalized weight',
  args: z.strictObject({
    ...source,
    with: inputFile('Step, ordered step list, or second signal when using --weight (- for stdin)'),
    weight: inputFile('Normalized signal controlling the blend (- for stdin)').optional(),
    passThrough,
  }),
  result: signalSchema,
  async run({ env }, args) {
    const files = comparisonInputs(env)
    const extend = extendSignal(await readSource(files, args))
    const doc = await readOperand(files, args.with, 'with')
    if (args.weight) {
      const other = doc.interpret(signalSchema.parse)
      const weight = (await readOperand(files, args.weight, 'weight')).interpret(signalSchema.parse)
      return extend([{ kind: 'blend', other, weight }])
    }
    const additions = doc.interpret((value) =>
      Array.isArray(value) ? steps.parse(value) : [step.parse(value)],
    )
    return extend(additions)
  },
})

export const connectPort = operation({
  ...readFile,
  verb: 'connect',
  summary: 'Bind a signal to an inlet, optionally sampling then mapping an explicit interval',
  args: z.strictObject({
    ...source,
    target: inputFile('Destination inlet (- for stdin)'),
    sample: z.boolean().describe('Append a sample step on the destination clock').optional(),
    remap: inputFile('Input and output ranges to append after sampling (- for stdin)').optional(),
    passThrough,
  }),
  result: binding,
  async run({ env }, args) {
    const files = comparisonInputs(env)
    const signal = (await readSource(files, args)).interpret(signalSchema.parse)
    const target = (await readOperand(files, args.target, 'target')).interpret(inletSchema.parse)
    const map = args.remap
      ? (await readOperand(files, args.remap, 'remap')).interpret(ranges.parse)
      : undefined
    return binding.parse(portBinding(signal, target, args.sample, map))
  },
})
