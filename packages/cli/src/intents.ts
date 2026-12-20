import { z } from 'zod'
import {
  compileScenario,
  editScenario,
  editSchema,
  errorSchema,
  evaluateIntent,
  intentSchema,
  issue,
  scenarioSchema,
  solveIntent,
  sourceSchema,
} from './core.js'
import { passThrough, runFile, verification, readFile } from './contracts.js'
import {
  revisionedSource,
  documents,
  publishDocument,
  edit,
  encode,
  expectRevision,
  preview,
} from './documents.js'
import {
  decode,
  located,
  readOperand,
  readSource,
  relocateProjection,
  source,
  type Diagnose,
} from './input.js'
import { remapSource } from './locations.js'
import { serializeJSON } from './json.js'
import { author, eventFields, scenarioSources } from './program.js'
import { inputFile, identifier, ObservedFailure, reject, text, unwrap } from './protocol.js'
import { operation, type Resource } from './registry.js'

type SourceDocument = Awaited<ReturnType<typeof readSource>>

/** The intent reader prefixes compilation errors with "source". Nested
 * schema details still belong to the scenario, and expansion traces point
 * back through the same prefix. Keep the engine error itself unchanged. */
export function intentInput(input: SourceDocument) {
  const traceSource: SourceDocument['trace'] = (kind, index, path, project) => {
    const target = ['source', ...path]
    input.trace(kind, index, target, relocateProjection(project, path, target))
  }
  const diagnose: Diagnose = (error) => {
    const entries = input.diagnose(error)
    const nested =
      error.code === 'schema.invalid' && error.path[0] === 'source' && entries[0]?.path[0] !== 'source'
    return remapSource(
      () => entries,
      input.diagnose,
      (path) => {
        if (nested) return ['source', ...path]
        if (path[0] === 'source' && (path[1] === 'entities' || path[1] === 'systems'))
          return path.slice(1)
        return undefined
      },
    )(error)
  }
  return {
    traceSource,
    interpret: <T>(read: (value: unknown) => T) => located(diagnose, () => read(input.value)),
  }
}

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
  schemas: { intent: intentSchema, 'scenario-edit': editSchema, edit: editSchema },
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
        const spec = (await readSource(env, args)).interpret(intentSchema.parse)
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
        const doc = intentInput(await readSource(env, args))
        const sources = { ...(await scenarioSources(env, args)), traceSource: doc.traceSource }
        return doc.interpret((spec) =>
          tested(unwrap(evaluateIntent(spec, sources, { frames: args.frames }))),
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
        const doc = intentInput(await readSource(env, args))
        const sources = { ...(await scenarioSources(env, args)), traceSource: doc.traceSource }
        const result = doc.interpret((spec) =>
          unwrap(
            solveIntent(spec, sources, {
              candidates: args.candidates,
              frames: args.frames,
            }),
          ),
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
      change: inputFile('Scenario edit or - for stdin'),
      data: author.data,
      plugins: author.plugins,
      ...(verb === 'apply' && { dryRun: z.boolean().optional() }),
    }),
    result: editReport,
    async run({ env, command }, args) {
      const base = await revisionedSource(env, args.file)
      const current = base.interpret(sourceSchema.parse)
      const apply = verb === 'apply' && !args.dryRun
      expectRevision(command.context.expectedRevision, base.revision, apply)
      const patch = await readOperand(env, args.change, 'change')
      const change = patch.interpret(editSchema.parse)
      const next = located(patch.diagnose, () => unwrap(editScenario(current, change)))
      const sources = await scenarioSources(env, args)
      const diagnose = remapSource(
        base.diagnose,
        patch.diagnose,
        ([key, index, options, name, ...tail]) => {
          if (key !== 'compose' || options !== 'options') return undefined
          const editIndex = change.edits.findIndex((e) => e.call === index && e.option === name)
          if (editIndex < 0) return undefined
          return change.edits[editIndex].to.exists
            ? ['edits', editIndex, 'to', 'value', ...tail]
            : ['edits', editIndex, 'to']
        },
      )
      const compiled = located(diagnose, () =>
        compileScenario(next, { ...sources, traceSource: base.trace }),
      )
      const output = encode(args.file, next)
      const reloaded = compileScenario(decode(output, args.file), sources)
      if (serializeJSON(compiled.ir) !== serializeJSON(reloaded.ir))
        reject('scenario.roundTrip', ['source'], '저장할 시나리오의 IR이 달라졌습니다.')
      const changed = serializeJSON(next) !== serializeJSON(current)
      const store = documents(env)
      const result = editReport.parse({
        baseRevision: base.revision,
        nextRevision: changed ? store.revision(output) : base.revision,
        applied: apply && changed,
        change,
        source: next,
      })
      await publishDocument(store, args.file, base.revision, output, result.applied)
      return result
    },
  }),
)
