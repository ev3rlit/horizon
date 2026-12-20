import { z } from 'zod'
import { musicReviewSchema } from './core.js'
import {
  inspectMusic,
  inspectSoundtrack,
  maxOutputs,
  maxStems,
  musicSchema,
  soundtrackSchema,
  type MusicFrame,
  type Transition,
} from './core-audio.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, source } from './input.js'
import { evaluatedInspection, inspectorInput, inspectSummary } from './inspection.js'
import { mixSchemas, mixSoundtrack } from './music-mix.js'
import { musicSummary, prepareSoundtrack } from './music-plan.js'
import { frameTime, presentationSeconds, presentationTime } from './presentation-time.js'
import { unwrap } from './protocol.js'
import { operation, type Resource } from './registry.js'
import { reports, soundtrackRecipes } from './soundtrack-authoring.js'

const { kind, outputs } = soundtrackSchema.shape
const id = musicSchema.shape.id
const subject = z.strictObject({ ...source, passThrough })
const index = z.int().nonnegative()
const count = index.max(maxOutputs)
const transition = z.strictObject({
  output: index.lt(maxOutputs),
  route: id,
  tick: index,
  length: index,
  target: index.lt(maxStems),
  from: z.array(z.number().nonnegative()).nonempty().max(maxStems),
  angle: z.number().nonnegative(),
}) satisfies z.ZodType<Transition>
const transitions = z.array(transition).max(maxOutputs)
const summary = z.strictObject({
  music: id,
  outputs: count,
  transitions,
  duration: z.number().nonnegative(),
}) satisfies z.ZodType<ReturnType<typeof inspectSoundtrack>>
// read() also supports negative times, before the first scheduled output.
const frame = musicReviewSchema.shape.frame.unwrap()
const sampled = frame.extend({ time: z.number() }) satisfies z.ZodType<MusicFrame>
const report = z.strictObject({ kind, music: musicSummary, soundtrack: summary })

export const soundtracks: Resource = {
  kind: 'soundtrack',
  aliases: ['soundtracks'],
  summary: 'An adaptive score with a timeline of committed game outputs',
  schemas: {
    ...mixSchemas,
    soundtrack: soundtrackSchema,
    'soundtrack-summary': summary,
    'music-frame': sampled,
    'music-transition': transition,
    'soundtrack-output': reports.schema,
  },
  operations: [
    ...soundtrackRecipes,
    mixSoundtrack,
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check linked routes, signal order and exact playback ticks',
      args: subject,
      result: z.union([
        soundtrackSchema,
        summary.extend({ valid: z.literal(true), kind, transitions: count }),
      ]),
      async run({ env }, args) {
        const { plan } = await prepareSoundtrack(env, args)
        if (args.passThrough) return plan.ir
        const summary = inspectSoundtrack(plan)
        return { valid: true, kind: plan.ir.kind, ...summary, transitions: summary.transitions.length }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Return the recording, the shared music, all game outputs or effective fades',
      args: subject.extend({ emit: z.enum(['ir', 'music', 'outputs', 'transitions']).optional() }),
      result: z.union([soundtrackSchema, musicSchema, outputs, transitions]),
      async run({ env }, args) {
        const { plan } = await prepareSoundtrack(env, args)
        switch (args.emit) {
          case 'transitions':
            return plan.transitions
          case 'music':
            return plan.ir.music
          case 'outputs':
            return plan.ir.outputs
          default:
            return plan.ir
        }
      },
    }),
    operation({
      ...readFile,
      verb: 'inspect',
      summary: 'Inspect a soundtrack and optionally sample gains or project a summary panel',
      args: subject.extend({
        inspector: inspectorInput,
        at: frameTime.describe('Nonnegative playback time for an optional gain frame'),
      }),
      conditions: [{ when: 'at', then: { exclude: ['inspector'] } }],
      result: z.union([
        report,
        report.extend({ frame }),
        report.extend({ inspection: evaluatedInspection }),
      ]),
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const { plan } = await prepareSoundtrack(files, args)
        const soundtrack = inspectSoundtrack(plan)
        const info = { kind: plan.ir.kind, music: inspectMusic(plan.music), soundtrack }
        if (args.inspector)
          return { ...info, inspection: await inspectSummary(files, args.inspector, soundtrack) }
        if (args.at === undefined) return info
        return { ...info, frame: unwrap(plan.read(presentationTime('music', args.at))) }
      },
    }),
    operation({
      ...readFile,
      verb: 'query',
      summary: 'Read a gain frame in stem order, including pre-roll before the first transition',
      args: subject.extend({ at: frameTime }),
      result: sampled,
      async run({ env }, args) {
        const { plan } = await prepareSoundtrack(env, args)
        return unwrap(plan.read(presentationSeconds(args.at)))
      },
    }),
  ],
}
