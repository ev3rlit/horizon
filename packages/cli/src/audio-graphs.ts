import { z } from 'zod'
import { audioGraphSchema, inspectAudioGraph } from './core-audio-graph.js'
import { graphNames } from './audio-members.js'
import { graphRecipes, graphParts } from './audio-graph-authoring.js'
import { audioSummary, audioLocations, prepareGraph, sampleGraph } from './audio-plan.js'
import { passThrough, readFile } from './contracts.js'
import { locateEdits } from './declaration-edits.js'
import { comparisonInputs, source } from './input.js'
import { evaluatedInspection, inspectorInput, inspectSummary } from './inspection.js'
import { inputFile } from './protocol.js'
import { jsonSchema, operation, type Resource } from './registry.js'

const { id, kind } = audioGraphSchema.shape
const { buses, assets, output, controls, steps, unused } = audioSummary.shape
const subject = z.strictObject({ ...source, passThrough })
const input = inputFile('Current values keyed by active control ID (- for stdin)')
const samples = z.array(z.number())
const inputSchema = z.strictObject({
  $schema: z.string(),
  type: z.literal('object'),
  additionalProperties: z.literal(false),
  required: z.array(id).optional(),
  properties: z.record(
    id,
    z.strictObject({
      type: z.literal('number'),
      minimum: z.number(),
      maximum: z.number(),
      description: z.string(),
    }),
  ),
})
const count = z.int().nonnegative()
export const audioGraphs: Resource = {
  kind: 'audio-graph',
  aliases: ['audio-graphs'],
  identifier: id,
  suggestions: { remove: graphNames },
  summary: 'Audio buses, parameter bindings and a terminal speaker',
  schemas: {
    'audio-graph': audioGraphSchema,
    'audio-graph-plan': audioSummary,
    'audio-part': graphParts.schema,
    'audio-controls': z.record(id, z.number()),
  },
  operations: [
    ...graphRecipes,
    operation({
      ...readFile,
      verb: 'describe',
      summary: 'Describe the required recordings and the JSON Schema for this graph’s control values',
      args: subject.extend({
        emit: z.literal('schema').describe('Return only the input value schema').optional(),
      }),
      result: z.union([z.strictObject({ id, assets, controls, inputSchema }), inputSchema]),
      async run({ env }, args) {
        const { plan } = await prepareGraph(env, args)
        const fields = plan.controls.map(({ id, range }) => [
          id,
          z.number().min(range.min).max(range.max).describe(range.unit),
        ])
        const schema = jsonSchema(z.strictObject(Object.fromEntries(fields)))
        return args.emit === 'schema'
          ? schema
          : { id: plan.ir.id, assets: plan.assets, controls: plan.controls, inputSchema: schema }
      },
    }),
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Resolve bus dependencies, stage units, shared controls and speaker inputs',
      args: subject,
      result: z.union([
        audioGraphSchema,
        z.strictObject({
          valid: z.literal(true),
          id,
          buses: count,
          assets: count,
          controls: count,
          unused: count,
        }),
      ]),
      async run({ env }, args) {
        const { plan } = await prepareGraph(env, args)
        return args.passThrough
          ? plan.ir
          : {
              valid: true,
              id: plan.ir.id,
              buses: plan.buses.length,
              assets: plan.assets.length,
              controls: plan.controls.length,
              unused: plan.unused.length,
            }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Return the declaration, reachable wiring, parameter slots, unused buses or edits',
      args: subject.extend({
        emit: z.enum(['ir', 'buses', 'assets', 'output', 'controls', 'unused', 'steps']).optional(),
      }),
      result: z.union([audioGraphSchema, buses, assets, output, controls, steps, unused]),
      async run({ env }, args) {
        return (await prepareGraph(env, args)).plan[args.emit ?? 'ir']
      },
    }),
    operation({
      ...readFile,
      verb: 'inspect',
      summary: 'Inspect an audio graph with optional readouts or one set of control values',
      args: subject.extend({ input: input.optional(), inspector: inspectorInput }),
      conditions: [{ when: 'input', then: { exclude: ['inspector'] } }],
      result: z.strictObject({
        kind,
        graph: audioSummary,
        inspection: evaluatedInspection.optional(),
        values: samples.optional(),
      }),
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const { plan } = await prepareGraph(files, args)
        const graph = inspectAudioGraph(plan)
        return {
          kind: plan.ir.kind,
          graph,
          ...(args.input && { values: await sampleGraph(files, plan, args.input) }),
          ...(args.inspector && { inspection: await inspectSummary(files, args.inspector, graph) }),
        }
      },
    }),
    operation({
      ...readFile,
      verb: 'query',
      summary: 'Sample named controls in execution order without opening a device',
      args: subject.extend({ input }),
      result: samples,
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const { plan } = await prepareGraph(files, args)
        return sampleGraph(files, plan, args.input)
      },
    }),
    operation({
      ...readFile,
      verb: 'explain',
      summary: 'Locate current buses, controls, speaker, edits and previous declarations',
      args: subject,
      result: audioLocations,
      async run({ env }, args) {
        const { doc, plan } = await prepareGraph(env, args)
        return {
          ...inspectAudioGraph(plan),
          buses: locateEdits(doc, plan.buses),
          output: locateEdits(doc, [plan.output])[0],
          controls: locateEdits(doc, plan.controls),
          steps: locateEdits(doc, plan.steps),
        }
      },
    }),
  ],
}
