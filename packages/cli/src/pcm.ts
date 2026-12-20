import { z } from 'zod'
import { compileMeterResult, replaySchema } from './core.js'
import { passThrough, runFile } from './contracts.js'
import { comparisonInputs, readOperand, readSource, source } from './input.js'
import { inputFile, unwrap } from './protocol.js'
import { operation } from './registry.js'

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
    pcm: inputFile('Decoded PCM document with sampleRate and channels (- for stdin)'),
    emit: z.enum(['reading', 'replay']).optional(),
    passThrough,
  }),
  result: z.union([reading, replaySchema]),
  async run({ env }, args) {
    const shared = comparisonInputs(env)
    const doc = await readSource(shared, args)
    const meter = doc.interpret((raw) => unwrap(compileMeterResult(raw)))
    const audio = await readOperand(shared, args.pcm, 'pcm')
    const page = audio.interpret((raw) => {
      const { sampleRate, channels } = pcmSchema.parse(raw)
      return unwrap(meter.read(sampleRate, ...channels.map((samples) => Float32Array.from(samples))))
    })
    return args.emit === 'replay' ? page.inputs : page
  },
})
