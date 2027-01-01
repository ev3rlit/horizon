import { z } from 'zod'
import * as analysis from '../../engine/src/observation/analysis/index.js'
import { readFile, runFile } from './contracts.js'
import { inputFile, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'
import { readOperand } from './input.js'
const file = inputFile('Spatial request document or - for stdin')
const input = z.strictObject({ file })
const pair = z.tuple([z.number(), z.number()])
const source = z.strictObject({
  width: z.int().positive(),
  height: z.int().positive(),
  values: z.array(z.number()),
  role: z.string(),
  unit: z.string(),
  quantity: z.string(),
  measure: z.string().optional(),
  axisUnit: z.string().optional(),
  evidence: z.enum(['estimated', 'derived', 'measured']).optional(),
  origin: pair.optional(),
  step: pair.optional(),
  validity: z.array(z.int()).optional(),
  weights: z.array(z.number()).optional(),
  axes: z.tuple([z.string(), z.string()]).optional(),
  frame: z.string().optional(),
  datum: z.string().optional(),
  encoding: z.string().optional(),
  commit: z.string().optional(),
  sample: z.enum(['node', 'center']).optional(),
  precision: z.enum(['f32', 'f64']).optional(),
  boundary: z.enum(['repeat', 'valid', 'clamp']).optional(),
})
const survey = z.strictObject({
  profile: analysis.profileSchema,
  features: z.array(z.string()),
  bindings: z.record(z.string(), z.union([source, analysis.regionSchema])),
  budget: z.int().positive().optional(),
})
const comparison = z.strictObject({
  reference: file,
  candidate: file,
  previous: file.optional(),
  rules: z
    .record(
      z.string(),
      z.strictObject({
        metric: z.enum(['absolute', 'relative', 'tv', 'wasserstein', 'jensenShannon']).optional(),
        tolerance: z.number().nonnegative().optional(),
        support: z.array(z.number()).optional(),
      }),
    )
    .optional(),
})
async function load(env: Environment, path: string, key: string) {
  const input = (await readOperand(env, path, key)).value as ReturnType<typeof analysis.pack> & {
    ok?: boolean
    value?: ReturnType<typeof analysis.pack>
  }
  return analysis.unpack(input.ok && input.value ? input.value : input)
}
function json<T>(v: T) {
  return z.json().parse(v)
}
export const spatial: Resource = {
  kind: 'spatial',
  summary: 'Measure aligned spatial channels, compare saved observations and query differences',
  schemas: {
    'spatial-profile': analysis.profileSchema,
    'spatial-descriptor': analysis.descriptorSchema,
    'spatial-comparison': analysis.comparisonSchema,
    'spatial-survey': survey,
    'spatial-evaluation': analysis.evaluationSchema,
  },
  operations: [
    operation({
      ...runFile,
      verb: 'analyze',
      summary: 'Execute the requested spatial features',
      args: input,
      result: z.json(),
      async run({ env }, args) {
        const doc = (await readOperand(env, args.file, 'request')).interpret(survey.parse)
        const bindings = Object.fromEntries(
          Object.entries(doc.bindings).map(([key, v]) => [key, Array.isArray(v) ? v : analysis.grid(v)]),
        )
        const plan = unwrap(analysis.compile(analysis.request(doc.profile, doc.features)))
        return json(
          analysis.pack(
            unwrap(await analysis.execute(plan, bindings, { budget: doc.budget, signal: env.signal })),
          ),
        )
      },
    }),
    operation({
      ...runFile,
      verb: 'compare',
      summary: 'Compare two saved descriptors without source access',
      args: input,
      result: z.json(),
      async run({ env }, args) {
        const d = (await readOperand(env, args.file, 'request')).interpret(comparison.parse)
        const a = await load(env, d.reference, 'reference'),
          b = await load(env, d.candidate, 'candidate'),
          p = d.previous ? await load(env, d.previous, 'previous') : undefined
        if (
          a.schema !== 'spatial-descriptor' ||
          b.schema !== 'spatial-descriptor' ||
          (p && p.schema !== 'spatial-comparison')
        )
          throw Error('expected descriptors and optional prior comparison')
        return json(analysis.pack(analysis.compare(a, b, d.rules, p)))
      },
    }),
    operation({
      ...readFile,
      verb: 'get',
      summary: 'Query a comparison archive or a single observation',
      args: z.strictObject({
        result: file,
        feature: z.string().optional(),
        region: analysis.regionSchema.optional(),
        scale: z.tuple([z.number().positive(), z.number().positive()]).optional(),
        channel: z.string().optional(),
        sort: z.enum(['distance', 'change', 'excess']).optional(),
        desc: z.boolean().optional(),
        limit: z.int().nonnegative().optional(),
        state: z.string().optional(),
        evidence: z.boolean().optional(),
      }),
      result: z.json(),
      async run({ env }, args) {
        const d = await load(env, args.result, 'result')
        if (d.schema === 'spatial-descriptor')
          return json(args.feature ? (d.features[args.feature] ?? null) : d)
        const result = analysis.rows(d, args)
        return json(
          args.evidence
            ? result
            : { counts: result.counts, rows: result.rows.map(({ evidence: _e, ...rest }) => rest) },
        )
      },
    }),
  ],
}
