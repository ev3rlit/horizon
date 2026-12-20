import { z } from 'zod'
import { musicSchema, pcm, type MixReport, type PCM } from './core-audio.js'
import { runFile, passThrough } from './contracts.js'
import { comparisonInputs, located, readOperand, source, type Diagnose } from './input.js'
import { remapSource } from './locations.js'
import { prepareSoundtrack } from './music-plan.js'
import { pcmSchema } from './pcm.js'
import { checkCancelled, inputFile, unwrap } from './protocol.js'
import { operation } from './registry.js'

const sources = z
  .record(musicSchema.shape.id, pcmSchema)
  .refine((blocks) => Object.keys(blocks).length > 0, 'Supply at least one stem')
  .meta({ minProperties: 1 })
const index = z.int().nonnegative()
const reportSchema = z.strictObject({
  start: index,
  frames: z.int().positive(),
  peak: z.number().nonnegative(),
  overloads: index,
  clipped: index,
}) satisfies z.ZodType<MixReport>
// The float policy may legitimately produce values beyond full scale.
// Meter input continues to use the normalized PCM schema.
const mixed = pcmSchema.extend({
  channels: z.array(z.array(z.number()).nonempty()).nonempty().max(32),
})
const result = z.strictObject({ report: reportSchema, pcm: mixed })
export const mixSchemas = {
  'soundtrack-sources': sources,
  'soundtrack-mix': result,
  'mixed-pcm': mixed,
  'mix-report': reportSchema,
}

function planeData(block: z.output<typeof pcmSchema>): PCM {
  return pcm(block.sampleRate, ...block.channels.map((samples) => Float32Array.from(samples)))
}

export const mixSoundtrack = operation({
  ...runFile,
  verb: 'mix',
  summary: 'Mix one aligned block of decoded PCM with the soundtrack gains',
  args: z.strictObject({
    ...source,
    sources: inputFile('A PCM block for each active stem, keyed by stem name (- for stdin)'),
    start: index
      .describe('Absolute frame number at the start of the supplied blocks (default 0)')
      .optional(),
    policy: z.enum(['reject', 'clip', 'float']).describe('Overload policy (default reject)').optional(),
    emit: z.enum(['mix', 'report', 'pcm']).optional(),
    passThrough,
  }),
  result: z.union([result, reportSchema, mixed]),
  async run({ env }, args) {
    const files = comparisonInputs(env)
    const { doc, plan } = await prepareSoundtrack(files, args)
    const samples = await readOperand(files, args.sources, 'sources')
    const blocks = samples.interpret(sources.parse)
    const inputs = Object.fromEntries(
      Object.entries(blocks).map(([id, block]) => [id, planeData(block)]),
    )
    // Use the score order even if the serialized map is reordered. The core
    // checks that the remaining blocks have exactly the same format.
    const first = plan.music.stems.find((s) => Object.hasOwn(inputs, s.id))?.id ?? Object.keys(inputs)[0]
    const format = inputs[first]
    const output = pcm(format.sampleRate, ...format.channels.map((row) => new Float32Array(row.length)))
    const diagnose: Diagnose = (problem) => {
      const [root, name] = problem.path
      if (problem.code === 'audio.missing') {
        const stem = plan.music.stems.find((s) => s.id === name)
        if (stem)
          return remapSource(doc.diagnose, doc.diagnose, () => ['music', ...stem.source, 'id'])(problem)
      }
      if (root === 'sources')
        return remapSource(samples.diagnose, samples.diagnose, (path) => path.slice(1))(problem)
      if (root === 'output' && problem.code !== 'audio.overload')
        return remapSource(samples.diagnose, samples.diagnose, (path) => [first, ...path.slice(1)])(
          problem,
        )
      return []
    }
    checkCancelled(env.signal)
    const report = located(diagnose, () =>
      unwrap(plan.mixInto(args.start ?? 0, inputs, output, args.policy)),
    )
    if (args.emit === 'report') return report
    const block = {
      sampleRate: output.sampleRate,
      channels: output.channels.map((data) => Array.from(data)),
    }
    return args.emit === 'pcm' ? block : { report, pcm: block }
  },
})
