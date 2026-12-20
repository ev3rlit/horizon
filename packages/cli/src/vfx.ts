import { z } from 'zod'
import { inspectVfx, vfxSchema } from './core-vfx.js'
import { passThrough, readFile } from './contracts.js'
import { locateEdits } from './declaration-edits.js'
import { comparisonInputs, located, source } from './input.js'
import { evaluatedInspection, inspectorInput, inspectSummary } from './inspection.js'
import { inputFile, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'
import { effectColumns, effectFrame, effectSummary, locatedEffect } from './vfx-contracts.js'
import { effectRecipes, layerParts } from './vfx-authoring.js'
import { layerNames } from './vfx-layers.js'
import { frameTime, launch, prepareEffect, visualTime } from './vfx-plan.js'

const subject = z.strictObject({ ...source, passThrough })
const emission = inputFile('Emission with a position, surface normal and seed (- for stdin)')
const { kind, id } = vfxSchema.shape
const { duration, capacity, layers, steps, order } = effectSummary.shape
const report = z.strictObject({ kind, vfx: effectSummary })

async function sample(
  env: Environment,
  { doc, plan }: Awaited<ReturnType<typeof prepareEffect>>,
  file: string,
  at?: string,
) {
  const time = visualTime(at)
  const run = await launch(env, plan, file)
  // An invalid clock belongs to the request. Calculation failures carry
  // the address of the layer whose motion the engine evaluated.
  const diagnose: typeof doc.diagnose = (error) => (error.code === 'vfx.time' ? [] : doc.diagnose(error))
  return {
    frame: () => located(diagnose, () => unwrap(run.read(time))),
    columns: () =>
      located(diagnose, () => {
        const buffer = unwrap(run.readInto(plan.createBuffer(), time))
        return {
          positions: Array.from(buffer.positions),
          velocities: Array.from(buffer.velocities),
          ages: Array.from(buffer.ages),
          radii: Array.from(buffer.radii),
          opacities: Array.from(buffer.opacities),
        }
      }),
  }
}

export const effectsVfx: Resource = {
  kind: 'vfx',
  aliases: ['visual-effect', 'visual-effects'],
  summary: 'Seeded particle effects, dependency order and elapsed frames',
  identifier: id,
  suggestions: { remove: layerNames },
  schemas: {
    vfx: vfxSchema,
    'vfx-part': layerParts.schema,
    'vfx-frame': effectFrame,
    'vfx-columns': effectColumns,
    'vfx-plan': effectSummary,
  },
  operations: [
    ...effectRecipes,
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check unit tracks, active layer references, timing and particle capacity',
      args: subject,
      result: z.union([
        vfxSchema,
        z.strictObject({
          valid: z.literal(true),
          kind,
          id,
          duration,
          capacity,
          layers: z.int().nonnegative(),
        }),
      ]),
      async run({ env }, args) {
        const { plan } = await prepareEffect(env, args)
        return args.passThrough
          ? plan.ir
          : {
              valid: true,
              kind: plan.ir.kind,
              id: plan.ir.id,
              duration: plan.duration,
              capacity: plan.capacity,
              layers: plan.layers.length,
            }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Compile a visual effect and select the IR, layer layout, edits or execution order',
      args: subject.extend({ emit: z.enum(['ir', 'layers', 'steps', 'order']).optional() }),
      result: z.union([vfxSchema, layers, steps, order]),
      async run({ env }, args) {
        return (await prepareEffect(env, args)).plan[args.emit ?? 'ir']
      },
    }),
    operation({
      ...readFile,
      verb: 'explain',
      summary: 'Trace active layers and edit history back to exact ranges in the effect declaration',
      args: subject,
      result: locatedEffect,
      async run({ env }, args) {
        const { doc, plan } = await prepareEffect(env, args)
        return {
          ...inspectVfx(plan),
          steps: locateEdits(doc, plan.steps),
          layers: locateEdits(doc, plan.layers),
        }
      },
    }),
    operation({
      ...readFile,
      verb: 'inspect',
      summary: 'Read the effect plan with an optional inspector or one frame of a seeded emission',
      args: subject.extend({ emission: emission.optional(), at: frameTime, inspector: inspectorInput }),
      conditions: [
        { when: 'emission', then: { exclude: ['inspector'] }, otherwise: { exclude: ['at'] } },
      ],
      result: z.union([
        report,
        report.extend({ frame: effectFrame }),
        report.extend({ inspection: evaluatedInspection }),
      ]),
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const effect = await prepareEffect(files, args)
        const vfx = inspectVfx(effect.plan)
        const base = { kind: effect.plan.ir.kind, vfx }
        if (args.inspector)
          return { ...base, inspection: await inspectSummary(files, args.inspector, vfx) }
        if (!args.emission) return base
        const instance = await sample(files, effect, args.emission, args.at)
        return { ...base, frame: instance.frame() }
      },
    }),
    operation({
      ...readFile,
      verb: 'query',
      summary: 'Sample the visible particles or the packed position, velocity and layer columns',
      args: subject.extend({ emission, at: frameTime, emit: z.enum(['frame', 'columns']).optional() }),
      result: z.union([effectFrame, effectColumns]),
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const instance = await sample(files, await prepareEffect(files, args), args.emission, args.at)
        return args.emit === 'columns' ? instance.columns() : instance.frame()
      },
    }),
  ],
}
