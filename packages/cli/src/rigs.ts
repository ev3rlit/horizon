import { z } from 'zod'
import { quantitySchema } from './core.js'
import { compileRigResult, constraintSchema, inspectRig, rigSchema } from './core-animation.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, located, readSource, source, type Source } from './input.js'
import {
  constraintTrace,
  contactSample,
  jointId,
  jointPose,
  jointReading,
  requireJoint,
  selectJoint,
  rigSummary,
} from './joint-contracts.js'
import { overlaidSource } from './locations.js'
import { driverFields, driverConditions, driverInput } from './motion-driver.js'
import { elapsed } from './program.js'
import { inputFile, reject, text, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'
import { rigRecipes } from './rig-authoring.js'
import { jointTrace, timeline, traceJoint } from './rig-trace.js'

const { kind, skeleton, motion } = rigSchema.shape
const input = z.strictObject({ ...source, passThrough })
const sample = input.extend({
  at: text.describe('Elapsed seconds or duration (default 0)').optional(),
  ...driverFields,
})

async function prepare(env: Environment, args: Source) {
  const doc = await readSource(env, args)
  const plan = doc.interpret((raw) => unwrap(compileRigResult(raw)))
  return { doc, plan }
}

async function read(
  env: Environment,
  args: z.output<typeof sample> & { trace?: boolean },
  joint?: string,
) {
  const time = elapsed(args.at ?? '0')
  const files = comparisonInputs(env)
  const { doc, plan } = await prepare(files, args)
  requireJoint(plan.rest, joint)
  if (!plan.driver && (args.driver !== undefined || args.measure)) {
    const option = args.measure ? 'measure' : 'driver'
    reject('animation.option', ['arguments', option], '단일 클립에는 구동값을 지정할 수 없습니다.', {
      option,
    })
  }
  const control = plan.driver ? await driverInput(files, plan.driver, args) : undefined
  const driver = control?.driver
  const frame = located(overlaidSource(doc.diagnose, ['driver'], control?.doc?.diagnose), () => {
    if (!args.trace) return { pose: unwrap(plan.read(time, driver)) }
    const { pose, constraints, contacts } = unwrap(plan.trace(time, driver))
    return {
      pose,
      constraints: { steps: plan.constraints, results: constraints },
      ...(contacts && { contacts }),
    }
  })
  return { plan, time, ...frame, ...(driver && { driver }) }
}

export const rigs: Resource = {
  kind: 'rig',
  aliases: ['rigs'],
  summary: 'A linked skeleton driven by a clip or blend tree',
  schemas: {
    rig: rigSchema,
    'rig-summary': rigSummary,
    'rig-constraint': constraintSchema,
    'constraint-trace': constraintTrace,
    'contact-sample': contactSample,
    'rig-motion': motion,
    'rig-timeline': timeline,
    'joint-trace': jointTrace,
  },
  suggestions: {
    async joint({ env, file }) {
      if (!file || file === '-') return []
      return (await prepare(env, { file })).plan.order
    },
  },
  operations: [
    ...rigRecipes,
    operation({
      ...readFile,
      verb: 'trace',
      summary: 'Read one joint over a complete ordered list of times and optional driver measures',
      args: input.extend({
        joint: jointId,
        timeline: inputFile('1–4096 samples in rig-timeline format (- for stdin)'),
      }),
      result: jointTrace,
      async run({ env }, args) {
        const files = comparisonInputs(env)
        return traceJoint(files, await prepare(files, args), args)
      },
    }),
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check motion, hierarchy, channel names and units',
      args: input,
      result: z.union([rigSchema, rigSummary.extend({ valid: z.literal(true), kind })]),
      async run({ env }, args) {
        const { plan } = await prepare(env, args)
        return args.passThrough ? plan.ir : { kind: plan.ir.kind, valid: true, ...inspectRig(plan) }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary:
        'Return the rig, one part, bindings, rest pose, declared constraints or ordered solver steps',
      args: input.extend({
        emit: z
          .enum(['rig', 'skeleton', 'motion', 'bindings', 'rest', 'constraints', 'steps'])
          .optional(),
      }),
      result: z.union([
        rigSchema,
        skeleton,
        motion,
        rigSummary.shape.bindings,
        jointPose,
        z.array(constraintSchema),
        constraintTrace.shape.steps,
      ]),
      async run({ env }, args) {
        const { plan } = await prepare(env, args)
        switch (args.emit) {
          case 'motion':
          case 'skeleton':
            return plan.ir[args.emit]
          case 'steps':
            return plan.constraints
          case 'constraints':
            return plan.ir.constraints ?? []
          case 'bindings':
          case 'rest':
            return plan[args.emit]
          default:
            return plan.ir
        }
      },
    }),
    operation({
      ...readFile,
      verb: 'inspect',
      summary: 'Inspect channel bindings, driver and joint pose at a time',
      args: sample.extend({
        trace: z
          .boolean()
          .describe('Include constraint execution order, reach distances and surface contacts')
          .optional(),
      }),
      conditions: driverConditions,
      result: z.strictObject({
        kind,
        rig: rigSummary,
        time: z.number(),
        driver: quantitySchema.optional(),
        pose: jointPose,
        constraints: constraintTrace.optional(),
        contacts: z.array(contactSample).nonempty().optional(),
      }),
      async run({ env }, args) {
        const { plan, ...sample } = await read(env, args)
        return { kind: plan.ir.kind, rig: inspectRig(plan), ...sample }
      },
    }),
    operation({
      ...readFile,
      verb: 'query',
      summary: 'Sample all joint transforms or one named joint',
      args: sample.extend({ joint: jointId.optional() }),
      conditions: driverConditions,
      result: jointReading,
      async run({ env }, args) {
        const { pose } = await read(env, args, args.joint)
        return selectJoint(pose, args.joint)
      },
    }),
  ],
}
