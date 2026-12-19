import { z } from 'zod'
import {
  compileTrials,
  until,
  maxTrialWorkers,
  milliseconds,
  task,
  taskSchema,
  timeout,
  readTrials,
  trials,
  trial,
  seeds,
  trialsSchema,
  trialReportSchema,
  recordingSchema,
  ref,
  issue,
  type TrialReport,
  type Trials,
} from './core.js'
import { passThrough, readFile, runFile } from './contracts.js'
import { located, readOperand, readSource, source, type Diagnose } from './input.js'
import { remapSource } from './locations.js'
import { elapsed } from './program.js'
import { recordingInput, recordingTarget } from './recordings.js'
import { inputFile, ObservedFailure, reject, text, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

const identifier = trialsSchema.shape.runs.element.shape.id
const signals = z.array(text).min(1).max(128).describe('JSON array of entity.component names')
const series = {
  seeds: z.array(z.uint32()).min(1).max(2048).describe('Seed overrides in declaration order').optional(),
  passThrough,
}

const observation = {
  ...source,
  passThrough,
  at: text.describe('Limit each recording to elapsed seconds or a duration').optional(),
}
function observedPlan(doc: Awaited<ReturnType<typeof readSource>>, at?: string) {
  const limit = at === undefined ? undefined : until(elapsed(at))
  return doc.interpret((value) => compileTrials(limit ? limit(value) : value))
}

type Recording = z.infer<typeof recordingSchema>
function rows(id: string, spec: Recording, values?: number[]) {
  if (!values) return [trial(id, spec)]
  // Let the engine generate IDs and seeds. Keep the potentially large
  // arrays shared until the trials reader has checked the expanded budget.
  const { inputs, samples, seed: _, ...timing } = spec
  return seeds(id, timing, values).map((row) => ({
    ...row,
    recording: { ...row.recording, inputs, samples },
  }))
}
function references(keys: string[]) {
  return keys.map((key, index) => {
    const [entity, component, ...other] = key.split('.')
    if (!entity || !component || other.length)
      reject('trial.signal', ['arguments', 'signals', index], 'entity.component를 지정하세요.', { key })
    return ref(entity, component)
  })
}

function extend(
  base: Trials | Trials['game'],
  id: string,
  keys: string[],
  spec: Recording,
  values: number[] | undefined,
  record: Diagnose,
  main?: Diagnose,
) {
  const start = 'runs' in base ? base.runs.length : 0
  const existingSignals = 'signals' in base ? base.signals.length : 0
  // A generated trial name or a --signals entry has no range in the
  // recording file. Only map fields that actually came from one document.
  const original: Diagnose = (error) =>
    (main ?? record)(error).filter(({ path: [section, index, field] }) => {
      if (section === 'runs' && typeof index === 'number') return index < start || field === 'recording'
      if (section === 'signals' && typeof index === 'number') return index < existingSignals
      return !!main && section === 'game'
    })
  const diagnose = remapSource(original, record, (path) =>
    path[0] === 'runs' && typeof path[1] === 'number' && path[1] >= start && path[2] === 'recording'
      ? path.slice(3)
      : undefined,
  )
  return located(
    diagnose,
    () => compileTrials(trials(base, references(keys), rows(id, spec, values))).ir,
  )
}

// As in the core inspector, an interrupted input can be followed by
// successful work. Only a failed or incomplete row prevents completion.
function complete(runs: TrialReport, diagnose: Diagnose) {
  const failed = runs.findIndex((row) => !row.result.ok || !row.result.value.complete)
  if (failed < 0) return runs
  const result = runs[failed].result
  const error = result.ok ? issue('trial.stopped', { path: ['runs', failed] }) : result.error
  throw new ObservedFailure(error, { runs }, diagnose(error))
}
async function workerTask(env: Environment, file?: string) {
  const spec = file ? (await readOperand(env, file, 'task')).interpret(taskSchema.parse) : undefined
  const policies = spec?.policies ?? []
  const declared = policies.find((p) => p.kind === 'timeout')?.duration
  // The task may shorten the host's deadline but cannot extend it.
  const maximum = milliseconds(env.timeoutMs ?? 30000)
  const deadline = declared !== undefined && declared < maximum ? declared : maximum
  return task(spec?.id ?? 'trials', ...policies.filter((p) => p.kind !== 'timeout'), timeout(deadline))
}

const group: Resource = {
  kind: 'trials',
  identifier,
  summary: 'Independent recordings of a game with selected numeric signals',
  schemas: { trials: trialsSchema },
  operations: [
    operation({
      ...readFile,
      verb: 'create',
      id: 'required',
      summary: 'Pair a recording and game with the signals and seeds to observe',
      args: z.strictObject({ ...recordingInput, signals, ...series }),
      result: trialsSchema,
      async run({ env, command }, args) {
        const record = await readSource(env, args)
        const spec = record.interpret(recordingSchema.parse)
        const game = await recordingTarget(env, args.game, args.plugins)
        return extend(game.ir, command.resource.id!, args.signals, spec, args.seeds, record.diagnose)
      },
    }),
    operation({
      ...readFile,
      verb: 'compose',
      id: 'required',
      summary: 'Append a named recording or seed series to a prior trial group',
      args: z.strictObject({
        ...source,
        with: inputFile('Recording to add (- for stdin)'),
        signals: signals.optional(),
        ...series,
      }),
      result: trialsSchema,
      async run({ env, command }, args) {
        const main = await readSource(env, args)
        const base = main.interpret(readTrials)
        const record = await readOperand(env, args.with, 'with')
        const spec = record.interpret(recordingSchema.parse)
        return extend(
          base,
          command.resource.id!,
          args.signals ?? [],
          spec,
          args.seeds,
          record.diagnose,
          main.diagnose,
        )
      },
    }),
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check all recording inputs, signal references and names before any trial runs',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([
        trialsSchema,
        z.strictObject({ valid: z.literal(true), runs: z.int(), signals: z.int() }),
      ]),
      async run({ env }, args) {
        const { ir } = (await readSource(env, args)).interpret(compileTrials)
        return args.passThrough ? ir : { valid: true, runs: ir.runs.length, signals: ir.signals.length }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Produce a standalone trial group with the game and all recordings',
      args: z.strictObject(observation),
      result: trialsSchema,
      async run({ env }, args) {
        return observedPlan(await readSource(env, args), args.at).ir
      },
    }),
    operation({
      ...runFile,
      verb: 'run',
      summary: 'Collect one result per recording in declaration order',
      args: z.strictObject({
        ...observation,
        workers: z
          .int()
          .min(1)
          .max(maxTrialWorkers)
          .describe('Use this many host workers instead of a sequential run')
          .optional(),
        task: inputFile('Task policies for worker execution (- for stdin)').optional(),
      }),
      result: trialReportSchema,
      async run({ env }, args) {
        if (args.task && !args.workers)
          reject('input.conflict', ['arguments', 'task'], '작업자 실행에는 --workers를 함께 지정하세요.')
        if (args.workers && !env.trialPool)
          reject(
            'trial.unavailable',
            ['arguments', 'workers'],
            '이 호스트가 제공하는 작업자 풀이 없습니다.',
          )
        const main = await readSource(env, args)
        const plan = observedPlan(main, args.at)
        if (!args.workers) return complete(unwrap(plan.run()), main.diagnose)
        const policy = await workerTask(env, args.task)
        const result = await plan.dispatch(env.trialPool!(args.workers), {
          signal: env.signal,
          task: policy,
        })
        return complete(unwrap(result), main.diagnose)
      },
    }),
  ],
}

const report: Resource = {
  kind: 'trial-report',
  aliases: ['trial-reports'],
  summary: 'A saved array of per-run results',
  schemas: { 'trial-report': trialReportSchema },
  operations: [
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Validate the structure of a saved report, including failed rows',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([trialReportSchema, z.strictObject({ valid: z.literal(true), runs: z.int() })]),
      async run({ env }, args) {
        const data = (await readSource(env, args)).interpret(trialReportSchema.parse)
        return args.passThrough ? data : { valid: true, runs: data.length }
      },
    }),
  ],
}

const row: Resource = {
  kind: 'trial',
  identifier,
  summary: 'A single result in a saved trial report',
  async identifiers({ env, file }) {
    if (!file) return []
    return (await readSource(env, { file })).interpret(trialReportSchema.parse).map((item) => item.id)
  },
  operations: [
    operation({
      ...readFile,
      verb: 'inspect',
      id: 'required',
      summary: 'Read a named result without rerunning the game',
      args: z.strictObject({ ...source, passThrough }),
      result: trialReportSchema.element,
      async run({ env, command }, args) {
        const data = (await readSource(env, args)).interpret(trialReportSchema.parse)
        const id = command.resource.id!
        const matches = data.filter((item) => item.id === id)
        if (matches.length !== 1)
          reject(
            matches.length ? 'trial.duplicate' : 'trial.missing',
            ['resource', 'id'],
            '한 실행을 가리키는 이름을 지정하세요.',
            { id },
          )
        return matches[0]
      },
    }),
  ],
}
export const trialResources = [group, report, row]
