import { z } from 'zod'
import { inspectMusic, maxStems, musicSchema } from './core-audio.js'
import { passThrough, readFile } from './contracts.js'
import { locateEdits } from './declaration-edits.js'
import { comparisonInputs, source } from './input.js'
import { evaluatedInspection, inspectorInput, inspectSummary } from './inspection.js'
import { musicLocations, musicSummary, prepareMusic } from './music-plan.js'
import { scoreNames } from './music-members.js'
import { scoreParts, scoreRecipes } from './music-authoring.js'
import { operation, type Resource } from './registry.js'

const { kind, id } = musicSchema.shape
const { stems, routes, steps } = musicSummary.shape
const subject = z.strictObject({ ...source, passThrough })
export const musicResource: Resource = {
  kind: 'music',
  summary: 'Adaptive music stems and output routes with crossfades and optional sender filters',
  schemas: { music: musicSchema, 'music-plan': musicSummary, 'music-part': scoreParts.schema },
  identifier: id,
  suggestions: { remove: scoreNames },
  operations: [
    ...scoreRecipes,
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check active stems, output routes, targets and exact fade durations',
      args: subject,
      result: z.union([
        musicSchema,
        z.strictObject({
          valid: z.literal(true),
          id,
          stems: z.int().positive().max(maxStems),
          routes: z.int().nonnegative(),
        }),
      ]),
      async run({ env }, args) {
        const { plan } = await prepareMusic(env, args)
        return args.passThrough
          ? plan.ir
          : { valid: true, id: plan.ir.id, stems: plan.stems.length, routes: plan.routes.length }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Return the reusable score or the active stem slots, routes or scoped edits',
      args: subject.extend({ emit: z.enum(['ir', 'stems', 'routes', 'steps']).optional() }),
      result: z.union([musicSchema, stems, routes, steps]),
      async run({ env }, args) {
        return (await prepareMusic(env, args)).plan[args.emit ?? 'ir']
      },
    }),
    operation({
      ...readFile,
      verb: 'inspect',
      summary: 'Read the music plan and optionally project it through an inspector',
      args: subject.extend({ inspector: inspectorInput }),
      result: z.strictObject({ kind, music: musicSummary, inspection: evaluatedInspection.optional() }),
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const { plan } = await prepareMusic(files, args)
        const music = inspectMusic(plan)
        return {
          kind: plan.ir.kind,
          music,
          ...(args.inspector && { inspection: await inspectSummary(files, args.inspector, music) }),
        }
      },
    }),
    operation({
      ...readFile,
      verb: 'explain',
      summary: 'Locate stems, routes and the original definition before each edit',
      args: subject,
      result: musicLocations,
      async run({ env }, args) {
        const { doc, plan } = await prepareMusic(env, args)
        return {
          id: plan.ir.id,
          stems: locateEdits(doc, plan.stems),
          routes: locateEdits(doc, plan.routes),
          steps: locateEdits(doc, plan.steps),
        }
      },
    }),
  ],
}
