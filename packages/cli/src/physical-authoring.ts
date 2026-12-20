import { z } from 'zod'
import {
  audioMeter,
  cadence,
  compileMeterResult,
  compileMotionResult,
  frequency,
  meterSchema,
  motionOptions,
  motionSchema,
  peak,
  rms,
} from './core.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, located, readOperand, type SourceDocument } from './input.js'
import { mapSources } from './locations.js'
import { elapsed } from './program.js'
import { inputFile, text, unwrap } from './protocol.js'
import { operation } from './registry.js'

const timing = z.strictObject({
  cadence: meterSchema.shape.clock.shape.id.describe('Name of this sampling clock'),
  frequency: meterSchema.shape.clock.shape.trigger.shape.count.describe('Number of ticks per window'),
  window: text.describe('Elapsed duration of one window (default 1s)').optional(),
  passThrough,
})

function clock(args: z.output<typeof timing>) {
  const window =
    args.window === undefined ? undefined : elapsed(args.window, undefined, ['arguments', 'window'])
  return cadence(args.cadence, frequency(args.frequency, window))
}

export const createMeter = operation({
  effect: 'read',
  permissions: ['read'],
  verb: 'create',
  id: 'required',
  summary: 'Declare a normalized RMS or peak receiver on a sampling clock',
  args: timing.extend({ analysis: meterSchema.shape.analysis.shape.kind.optional() }),
  result: meterSchema,
  run({ command }, args) {
    const doc = audioMeter(command.resource.id!, clock(args), args.analysis === 'peak' ? peak() : rms())
    return unwrap(compileMeterResult(doc)).ir
  },
})

const operands = {
  height: inputFile('Initial height measure in m (- for stdin)'),
  velocity: inputFile('Initial upward velocity measure in m/s, default 0 (- for stdin)').optional(),
  gravity: inputFile('Gravity magnitude measure in m/s2 (- for stdin)'),
  accepts: inputFile('Accepted gravity range in m/s2 (- for stdin)'),
}
type Operand = keyof typeof operands
export const createMotion = operation({
  ...readFile,
  verb: 'create',
  id: 'required',
  summary: 'Assemble a vertical body from typed measures and a gravity range',
  args: timing.extend(operands),
  result: motionSchema,
  async run({ env, command }, args) {
    const shared = comparisonInputs(env)
    const tick = clock(args)
    const docs = new Map<Operand, SourceDocument>()
    for (const key of Object.keys(operands) as Operand[]) {
      const file = args[key]
      if (file !== undefined) docs.set(key, await readOperand(shared, file, key))
    }
    const origin = mapSources(docs.get('height')!.diagnose, ([key, ...path]) => {
      const doc = docs.get(key as Operand)
      if (doc) return { diagnose: doc.diagnose, path }
    })
    // Operands can contain arbitrary measure trees. Let the engine validate
    // their units and supply the velocity default without casting their types.
    return located(
      (error) => origin(error).filter((item) => docs.has(item.path[0] as Operand)),
      () => {
        const options = motionOptions.parse({
          id: command.resource.id,
          clock: tick,
          ...Object.fromEntries([...docs].map(([key, doc]) => [key, doc.value])),
        })
        return unwrap(compileMotionResult({ kind: 'verticalBody', version: 1, ...options })).ir
      },
    )
  },
})
