import { z } from 'zod'
import {
  audioMeter,
  compileMeterResult,
  compileMotionResult,
  measureResult,
  meterSchema,
  motionOptions,
  motionSchema,
  peak,
  rms,
} from './core.js'
import { passThrough, readFile } from './contracts.js'
import { samplingClock, timing } from './cadence.js'
import {
  comparisonInputs,
  located,
  readOperand,
  readSource,
  source,
  type SourceDocument,
} from './input.js'
import { mapSources, overlaidSource } from './locations.js'
import { inputFile, unwrap } from './protocol.js'
import { operation, type Resource } from './registry.js'

export const createMeter = operation({
  effect: 'read',
  permissions: ['read'],
  verb: 'create',
  id: 'required',
  summary: 'Declare a normalized RMS or peak receiver on a sampling clock',
  args: timing.extend({ analysis: meterSchema.shape.analysis.shape.kind.optional() }),
  result: meterSchema,
  run({ command }, args) {
    const doc = audioMeter(
      command.resource.id!,
      samplingClock(args),
      args.analysis === 'peak' ? peak() : rms(),
    )
    return unwrap(compileMeterResult(doc)).ir
  },
})

const floorSchema = motionSchema.shape.floor.unwrap()
const surface = inputFile('Floor declaration with height and accepted range (- for stdin)')
export const floor: Resource = {
  kind: 'floor',
  aliases: ['floors'],
  summary: 'A reusable ground height, range and optional impact event for vertical motion',
  schemas: { floor: floorSchema },
  operations: [
    operation({
      ...readFile,
      verb: 'create',
      summary: 'Declare a floor from a height measure and accepted elevation range',
      args: z.strictObject({
        ...source,
        accepts: inputFile('Accepted floor height range in m (- for stdin)'),
        impact: floorSchema.shape.impact,
        passThrough,
      }),
      result: floorSchema,
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const height = await readSource(files, args)
        // Keep the original expression (including an elevation sample).
        // The motion compiler checks units, bounds and initial contact.
        height.interpret((value) => unwrap(measureResult(value)))
        const accepts = (await readOperand(files, args.accepts, 'accepts')).interpret(
          floorSchema.shape.accepts.parse,
        )
        return floorSchema.parse({
          kind: 'floor',
          height: height.value,
          accepts,
          ...(args.impact && { impact: args.impact }),
        })
      },
    }),
  ],
}

export const composeMotion = operation({
  ...readFile,
  verb: 'compose',
  summary: 'Add or replace the floor of a vertical body and check the initial state',
  args: z.strictObject({ ...source, floor: surface, passThrough }),
  result: motionSchema,
  async run({ env }, args) {
    const files = comparisonInputs(env)
    const base = await readSource(files, args)
    const body = base.interpret(motionSchema.parse)
    const ground = await readOperand(files, args.floor, 'floor')
    return located(
      overlaidSource(base.diagnose, ['floor'], ground.diagnose),
      () => unwrap(compileMotionResult({ ...body, floor: ground.value })).ir,
    )
  },
})

const operands = {
  height: inputFile('Initial height measure in m (- for stdin)'),
  velocity: inputFile('Initial upward velocity measure in m/s, default 0 (- for stdin)').optional(),
  gravity: inputFile('Gravity magnitude measure in m/s2 (- for stdin)'),
  accepts: inputFile('Accepted gravity range in m/s2 (- for stdin)'),
  floor: surface.optional(),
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
    const tick = samplingClock(args)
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
