import { z } from 'zod'
import { replaySchema } from './core.js'
import { passThrough, runFile } from './contracts.js'
import { comparisonInputs, readOperand, readSource, source } from './input.js'
import { inputFile, unwrap } from './protocol.js'
import { operation } from './registry.js'
import { measureInterleaved, readMeter } from './pcm-stream.js'

// Channel-major decoded samples. Check the original number before converting
// to Float32, where e.g. 1 + Number.EPSILON would silently round back to 1.
export const pcmSchema = z.strictObject({
  sampleRate: z.int().positive(),
  channels: z
    .array(z.array(z.number().min(-1).max(1)))
    .min(1)
    .max(32),
})
const reading = z.strictObject({
  frames: z.int().nonnegative(),
  pending: z.int().nonnegative(),
  inputs: replaySchema,
})

export const queryMeter = operation({
  ...runFile,
  verb: 'query',
  summary: 'Measure decoded PCM and return complete windows as timestamped replay inputs',
  args: z.strictObject({
    ...source,
    pcm: inputFile('PCM document or interleaved bytes (- for stdin)', { encoding: 'f32le' }),
    encoding: z.enum(['document', 'f32le']).describe('PCM format (default document)').optional(),
    sampleRate: pcmSchema.shape.sampleRate.describe('Frames per second for f32le').optional(),
    channels: z.int().min(1).max(32).describe('Number of interleaved channels for f32le').optional(),
    emit: z.enum(['reading', 'replay']).optional(),
    passThrough,
  }),
  conditions: [
    {
      when: 'encoding',
      is: 'f32le',
      then: { require: ['sampleRate', 'channels'] },
      otherwise: { exclude: ['sampleRate', 'channels'] },
    },
  ],
  result: z.union([reading, replaySchema]),
  async run({ env }, args) {
    const shared = comparisonInputs(env)
    const doc = await readSource(shared, args)
    const meter = doc.interpret(readMeter)
    const page =
      args.encoding === 'f32le'
        ? await measureInterleaved(shared, args.pcm, meter, {
            sampleRate: args.sampleRate!,
            channels: args.channels!,
          })
        : (await readOperand(shared, args.pcm, 'pcm')).interpret((raw) => {
            const { sampleRate, channels } = pcmSchema.parse(raw)
            return unwrap(
              meter.read(sampleRate, ...channels.map((samples) => Float32Array.from(samples))),
            )
          })
    return args.emit === 'replay' ? page.inputs : page
  },
})
