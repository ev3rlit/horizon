import { z } from 'zod'
import { measureResult, quantity, quantitySchema } from './core.js'
import { blendTreeSchema, clipSchema, inspectBlendTree } from './core-animation.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, located, readOperand, source } from './input.js'
import { prepareTree, treeRecipes } from './blend-authoring.js'
import { connectTree } from './clip-signals.js'
import { remapSource } from './locations.js'
import { elapsed } from './program.js'
import { inputFile, reject, text, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'
import { blendPreview, blendSummary, pose } from './track-contracts.js'

const { kind } = blendTreeSchema.shape
const input = z.strictObject({ ...source, passThrough })
const at = text.describe('Elapsed seconds or duration')
const sample = input.extend({
  at: at.optional(),
  driver: z.number().describe('Position in the declared axis unit (default first stop)').optional(),
  measure: inputFile('Expression yielding the driver quantity (- for stdin)').optional(),
})
const conditions = [{ when: 'driver', then: { exclude: ['measure'] } }]

async function readPose(env: Environment, args: z.output<typeof sample>) {
  const time = elapsed(args.at ?? '0')
  const files = comparisonInputs(env)
  const plan = await prepareTree(files, args)
  const doc = args.measure ? await readOperand(files, args.measure, 'measure') : undefined
  const driver = doc
    ? doc.interpret((value) => unwrap(measureResult(value)))
    : quantity(plan.ir.unit, args.driver ?? plan.stops[0])
  const read = () => unwrap(plan.read(time, driver))
  const pose = doc
    ? located(
        remapSource(doc.diagnose, doc.diagnose, ([key, ...path]) =>
          key === 'driver' ? path : undefined,
        ),
        read,
      )
    : read()
  return { plan, time, driver, pose }
}

export const blendTree: Resource = {
  kind: 'blend-tree',
  aliases: ['blend-trees'],
  summary: 'Clips on a typed driver axis with matching named channels',
  schemas: {
    'blend-tree': blendTreeSchema,
    'blend-summary': blendSummary,
    'blend-preview': blendPreview,
  },
  suggestions: {
    async channel({ env, file }) {
      if (!file) return []
      const plan = await prepareTree(env, { file })
      return plan.ir.stops[0].clip.channels.map(({ id }) => id)
    },
  },
  operations: [
    ...treeRecipes,
    connectTree,
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check axis order, channel names and compatible units',
      args: input,
      result: z.union([blendTreeSchema, blendSummary.extend({ kind, valid: z.literal(true) })]),
      async run({ env }, args) {
        const plan = await prepareTree(env, args)
        return args.passThrough
          ? plan.ir
          : { kind: plan.ir.kind, valid: true, ...inspectBlendTree(plan) }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Return all clips and original driver expressions after linking',
      args: input,
      result: blendTreeSchema,
      async run({ env }, args) {
        return (await prepareTree(env, args)).ir
      },
    }),
    operation({
      ...readFile,
      verb: 'inspect',
      summary: 'Show axis stops, combined bounds and a pose (default time 0)',
      args: sample,
      conditions,
      result: z.strictObject({
        kind,
        blendTree: blendSummary,
        time: z.number(),
        driver: quantitySchema,
        pose,
      }),
      async run({ env }, args) {
        const { plan, ...result } = await readPose(env, args)
        return { kind: plan.ir.kind, blendTree: inspectBlendTree(plan), ...result }
      },
    }),
    operation({
      ...readFile,
      verb: 'query',
      summary: 'Read a blended pose or one quantity for the selected driver and time',
      args: sample.extend({ at, channel: clipSchema.shape.channels.element.shape.id.optional() }),
      conditions,
      result: z.union([quantitySchema, pose]),
      async run({ env }, args) {
        const { pose } = await readPose(env, args)
        const id = args.channel
        if (!id) return pose
        if (!Object.hasOwn(pose, id))
          reject('channel.missing', ['arguments', 'channel'], '블렌드 트리의 채널 이름을 확인하세요.', {
            id,
          })
        return pose[id]
      },
    }),
  ],
}
