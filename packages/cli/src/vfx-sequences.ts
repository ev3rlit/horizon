import { z } from 'zod'
import {
  compileVfxSequenceResult,
  inspectVfxSequence,
  inspectVfx,
  vfxSequenceSchema,
  type BurstFrame,
} from './core-vfx.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, located, readSource, source, type Source } from './input.js'
import { evaluatedInspection, inspectorInput, inspectSummary } from './inspection.js'
import { unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'
import { effectFrame, effectSummary } from './vfx-contracts.js'
import { frameTime, visualTime, frameSource } from './vfx-plan.js'

const subject = z.strictObject({ ...source, passThrough })
const { kind, bursts } = vfxSequenceSchema.shape
const summary = z.strictObject({
  effect: effectSummary.shape.id,
  bursts: z.int().nonnegative(),
  peak: effectSummary.shape.capacity,
  // A burst on the last playable tick can finish after the scheduling limit.
  duration: z.number().nonnegative(),
}) satisfies z.ZodType<ReturnType<typeof inspectVfxSequence>>
const item = z.strictObject({
  index: z.int().nonnegative(),
  at: bursts.element.shape.at,
  frame: effectFrame,
}) satisfies z.ZodType<BurstFrame>
const frames = z.array(item)
const report = z.strictObject({ kind, sequence: summary, vfx: effectSummary })
const at = frameTime.describe('Absolute playback time in seconds or as a duration')

async function prepare(env: Environment, args: Source) {
  const doc = await readSource(env, args)
  const plan = doc.interpret((raw) => unwrap(compileVfxSequenceResult(raw)))
  const read = (time: number) => located(frameSource(doc), () => unwrap(plan.read(time)))
  return { doc, plan, read }
}
export const vfxSequences: Resource = {
  kind: 'vfx-sequence',
  aliases: ['vfx-sequences'],
  summary: 'Seek through overlapping emissions of the same visual effect',
  schemas: { 'vfx-sequence': vfxSequenceSchema, 'vfx-sequence-summary': summary, 'burst-frame': item },
  operations: [
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check the effect, occurrence order and peak particle budget',
      args: subject,
      result: z.union([vfxSequenceSchema, summary.extend({ valid: z.literal(true), kind })]),
      async run({ env }, args) {
        const { plan } = await prepare(env, args)
        return args.passThrough
          ? plan.ir
          : { valid: true, kind: plan.ir.kind, ...inspectVfxSequence(plan) }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Compile and return the complete replayable sequence',
      args: subject,
      result: vfxSequenceSchema,
      async run({ env }, args) {
        return (await prepare(env, args)).plan.ir
      },
    }),
    operation({
      ...readFile,
      verb: 'inspect',
      summary: 'Read both plans with optional sequence readouts or the visible bursts at a time',
      args: subject.extend({ at, inspector: inspectorInput }),
      conditions: [{ when: 'at', then: { exclude: ['inspector'] } }],
      result: z.union([
        report,
        report.extend({ time: z.number().nonnegative(), frames }),
        report.extend({ inspection: evaluatedInspection }),
      ]),
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const { plan, read } = await prepare(files, args)
        const sequence = inspectVfxSequence(plan)
        const result = { kind: plan.ir.kind, sequence, vfx: inspectVfx(plan.effect) }
        if (args.inspector)
          return { ...result, inspection: await inspectSummary(files, args.inspector, sequence) }
        if (args.at === undefined) return result
        const time = visualTime(args.at)
        return { ...result, time, frames: read(time) }
      },
    }),
    operation({
      ...readFile,
      verb: 'query',
      summary: 'Seek without changing the recording and read only visible bursts, in declaration order',
      args: subject.extend({ at: frameTime }),
      result: frames,
      async run({ env }, args) {
        const { read } = await prepare(env, args)
        return read(visualTime(args.at))
      },
    }),
  ],
}
