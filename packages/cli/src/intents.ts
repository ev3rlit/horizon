import { z } from 'zod'
import {
  compileScenario,
  editScenario,
  editSchema,
  EngineFault,
  errorSchema,
  evaluateIntent,
  intentSchema,
  issue,
  scenarioSchema,
  solveIntent,
  sourceSchema,
  type Result,
} from './core.js'
import { passThrough, runFile, verification, readFile } from './contracts.js'
import { document, documents, edit, encode, expectRevision, preview } from './documents.js'
import { decode, readDocument, source } from './input.js'
import { serializeJSON } from './json.js'
import { author, eventFields, scenarioSources } from './program.js'
import { identifier, ObservedFailure, reject, text } from './protocol.js'
import { operation, type Resource } from './registry.js'

export const intentReport = z.strictObject({
  passed: z.boolean(),
  checks: z.array(
    z.strictObject({ tick: z.int(), expected: z.number(), actual: z.number(), passed: z.boolean() }),
  ),
  outputs: eventFields.outputs,
  changes: z.array(z.json()),
  diagnostics: eventFields.diagnostics,
  omitted: eventFields.omitted,
  frames: z.int(),
  unexpected: errorSchema.optional(),
})
const solution = z.strictObject({
  source: sourceSchema,
  ir: scenarioSchema,
  change: editSchema,
  undo: editSchema,
  report: intentReport,
  verification,
  tried: z.int(),
  observed: z.int(),
})
function unwrap<T>(result: Result<T>) {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}
export function tested(report: z.output<typeof intentReport>) {
  if (report.passed) return report
  const i = report.checks.findIndex((item) => !item.passed)
  throw new ObservedFailure(
    issue('intent.unsatisfied', {
      kind: 'rejection',
      phase: 'runtime',
      path: i < 0 ? ['source', 'inputs'] : ['goals', i],
      context: i < 0 ? {} : { ...report.checks[i] },
      ...(report.unexpected && { cause: report.unexpected }),
    }),
    report,
  )
}
const frames = z.int().positive().describe('Maximum observations across candidates').optional()
export const intent: Resource = {
  kind: 'intent',
  aliases: ['intents'],
  summary: 'Engine-checked scenario goals and permitted option choices',
  schemas: { intent: intentSchema, 'scenario-edit': editSchema },
  operations: [
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Validate the shape of an intent before evaluating candidates',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([
        intentSchema,
        z.strictObject({ valid: z.literal(true), goals: z.int(), choices: z.int() }),
      ]),
      async run({ env }, args) {
        const spec = intentSchema.parse(await readDocument(env, args))
        return args.passThrough
          ? spec
          : { valid: true, goals: spec.goals.length, choices: spec.choices.length }
      },
    }),
    operation({
      ...runFile,
      verb: 'test',
      summary: 'Evaluate every goal without changing the scenario',
      args: z.strictObject({ ...author, frames }),
      result: intentReport,
      async run({ env }, args) {
        const spec = await readDocument(env, args)
        return tested(
          unwrap(evaluateIntent(spec, await scenarioSources(env, args.data), { frames: args.frames })),
        )
      },
    }),
    operation({
      ...runFile,
      verb: 'solve',
      summary: 'Search declared choices and verify the winning scenario by replay',
      args: z.strictObject({
        ...author,
        frames,
        candidates: z.int().positive().optional(),
        emit: z.enum(['source', 'ir', 'change', 'undo']).optional(),
        passThrough,
      }),
      result: z.union([solution, scenarioSchema, editSchema]),
      async run({ env }, args) {
        const spec = await readDocument(env, args)
        const result = unwrap(
          solveIntent(spec, await scenarioSources(env, args.data), {
            candidates: args.candidates,
            frames: args.frames,
          }),
        )
        return args.emit ? result[args.emit] : args.passThrough ? result.ir : result
      },
    }),
  ],
}

const editReport = z.strictObject({
  baseRevision: identifier,
  nextRevision: identifier,
  applied: z.boolean(),
  change: editSchema,
  source: sourceSchema,
})
export const scenarioEdits = (['plan', 'apply'] as const).map((verb) =>
  operation({
    ...(verb === 'apply' ? edit : preview),
    revision: true,
    verb,
    summary:
      verb === 'plan'
        ? 'Check the base values and recompile an option edit'
        : 'Commit an engine-checked scenario edit at the expected revision',
    args: z.strictObject({
      file: text,
      change: text.describe('Scenario edit or - for stdin'),
      data: author.data,
      ...(verb === 'apply' && { dryRun: z.boolean().optional() }),
    }),
    result: editReport,
    async run({ env, command }, args) {
      const base = await document(env, args.file, sourceSchema.parse)
      const apply = verb === 'apply' && !args.dryRun
      expectRevision(command.context.expectedRevision, base.revision, apply)
      const change = editSchema.parse(await readDocument(env, { file: args.change }))
      const next = unwrap(editScenario(base.value, change))
      const sources = await scenarioSources(env, args.data)
      const compiled = compileScenario(next, sources)
      const output = encode(args.file, next)
      const reloaded = compileScenario(decode(output, args.file), sources)
      if (serializeJSON(compiled.ir) !== serializeJSON(reloaded.ir))
        reject('scenario.roundTrip', ['source'], '저장할 시나리오의 IR이 달라졌습니다.')
      const changed = serializeJSON(next) !== serializeJSON(base.value)
      const store = documents(env)
      const result = editReport.parse({
        baseRevision: base.revision,
        nextRevision: changed ? store.revision(output) : base.revision,
        applied: apply && changed,
        change,
        source: next,
      })
      if (result.applied) await store.commit(args.file, base.revision, output)
      return result
    },
  }),
)
