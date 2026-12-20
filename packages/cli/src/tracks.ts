import { z } from 'zod'
import { expressionSchema, quantitySchema, signalSchema } from './core.js'
import { extendSignal } from './connection.js'
import { trackSummary as summary, trackPreview } from './track-contracts.js'
import {
  compileTrackResult,
  inspectTrack,
  sampleTrack,
  trackSchema,
  gameTime,
} from './core-animation.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, readSource, readOperand, source, type Source } from './input.js'
import { elapsed } from './program.js'
import { inputFile, text, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'
import { trackRecipes } from './track-authoring.js'

const kind = trackSchema.shape.kind
const input = z.strictObject({ ...source, passThrough })
const at = text.describe('Elapsed seconds or duration')
async function prepare(env: Environment, args: Source) {
  const doc = await readSource(env, args)
  return doc.interpret((value) => unwrap(compileTrackResult(value)))
}

export const track: Resource = {
  kind: 'track',
  aliases: ['tracks'],
  summary: 'Keyframes in one physical unit, sampled on the simulation clock',
  schemas: { track: trackSchema, 'track-summary': summary, 'track-preview': trackPreview },
  operations: [
    ...trackRecipes,
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check key order, precision and measure units',
      args: input,
      result: z.union([trackSchema, summary.extend({ kind, valid: z.literal(true) })]),
      async run({ env }, args) {
        const plan = await prepare(env, args)
        return args.passThrough ? plan.ir : { valid: true, kind: plan.ir.kind, ...inspectTrack(plan) }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Return checked keyframes with their original measure expressions',
      args: input,
      result: trackSchema,
      async run({ env }, args) {
        return (await prepare(env, args)).ir
      },
    }),
    operation({
      ...readFile,
      verb: 'inspect',
      summary: 'Show the duration, key count, bounds and value at a time (default 0)',
      args: input.extend({ at: at.optional() }),
      result: z.strictObject({ kind, track: summary, time: z.number(), value: quantitySchema }),
      async run({ env }, args) {
        const time = elapsed(args.at ?? '0')
        const plan = await prepare(env, args)
        return { kind: plan.ir.kind, track: inspectTrack(plan), time, value: unwrap(plan.read(time)) }
      },
    }),
    operation({
      ...readFile,
      verb: 'query',
      summary: 'Read a single quantity using the track playback mode',
      args: input.extend({ at }),
      result: quantitySchema,
      async run({ env }, args) {
        const time = elapsed(args.at)
        const plan = await prepare(env, args)
        return unwrap(plan.read(time))
      },
    }),
    operation({
      ...readFile,
      verb: 'connect',
      summary: 'Drive a track with game time, an expression, or a signal in seconds',
      args: input.extend({
        signal: inputFile('Playhead signal in seconds (- for stdin), returns a signal').optional(),
        expression: inputFile('Time expression (- for stdin), defaults to gameTime').optional(),
      }),
      conditions: [{ when: 'signal', then: { exclude: ['expression'] } }],
      result: z.union([expressionSchema, signalSchema]),
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const plan = await prepare(files, args)
        if (args.signal) {
          const extend = extendSignal(await readOperand(files, args.signal, 'signal'))
          return extend([{ kind: 'animate', track: plan.ir }])
        }
        const time = args.expression
          ? (await readOperand(files, args.expression, 'expression')).interpret(expressionSchema.parse)
          : gameTime()
        return sampleTrack(plan.ir, time)
      },
    }),
  ],
}
