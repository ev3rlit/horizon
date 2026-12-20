import { z } from 'zod'
import { quantitySchema } from './core.js'
import { clipSchema, compileClipResult, inspectClip } from './core-animation.js'
import { clipSummary, pose } from './track-contracts.js'
import { passThrough, readFile } from './contracts.js'
import { readSource, source, type Source } from './input.js'
import { elapsed } from './program.js'
import { reject, text, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

const { kind, channels } = clipSchema.shape
const input = z.strictObject({ ...source, passThrough })
const at = text.describe('Shared playhead in seconds or as a duration')
async function prepare(env: Environment, args: Source) {
  const doc = await readSource(env, args)
  return doc.interpret((value) => unwrap(compileClipResult(value)))
}

export const clip: Resource = {
  kind: 'clip',
  aliases: ['clips'],
  summary: 'Named tracks read at one time with their own units, durations and playback modes',
  schemas: { clip: clipSchema, 'clip-summary': clipSummary, pose },
  operations: [
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check channel names and all keyframe tracks',
      args: input,
      result: z.union([clipSchema, clipSummary.extend({ kind, valid: z.literal(true) })]),
      async run({ env }, args) {
        const plan = await prepare(env, args)
        return args.passThrough ? plan.ir : { valid: true, kind: plan.ir.kind, ...inspectClip(plan) }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Return the checked clip in channel order',
      args: input,
      result: clipSchema,
      async run({ env }, args) {
        return (await prepare(env, args)).ir
      },
    }),
    operation({
      ...readFile,
      verb: 'inspect',
      summary: 'Show the last key time, channel bounds and pose (default 0)',
      args: input.extend({ at: at.optional() }),
      result: z.strictObject({ kind, clip: clipSummary, time: z.number(), pose }),
      async run({ env }, args) {
        const time = elapsed(args.at ?? '0')
        const plan = await prepare(env, args)
        return { kind: plan.ir.kind, clip: inspectClip(plan), time, pose: unwrap(plan.read(time)) }
      },
    }),
    operation({
      ...readFile,
      verb: 'query',
      summary: 'Read the whole pose or one named channel as a quantity',
      args: input.extend({ at, channel: channels.element.shape.id.optional() }),
      result: z.union([quantitySchema, pose]),
      async run({ env }, args) {
        const time = elapsed(args.at)
        const plan = await prepare(env, args)
        const values = unwrap(plan.read(time))
        const id = args.channel
        if (id === undefined) return values
        if (!Object.hasOwn(values, id))
          reject('channel.missing', ['arguments', 'channel'], '클립의 채널 이름을 확인하세요.', { id })
        return values[id]
      },
    }),
  ],
}
