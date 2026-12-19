import { z } from 'zod'
import {
  compareReplays,
  errorSchema,
  frequency,
  recordingSchema,
  replayFrames,
  type ReplayFrame,
  type ReplayPlan,
} from './core.js'
import { passThrough, readFile, runFile, state, verification } from './contracts.js'
import { comparisonInputs, located, readOperand, readSource, source } from './input.js'
import { pluginFile } from './packages.js'
import { elapsed, eventFields, play, program, programSource } from './program.js'
import { checkCancelled, inputFile, reject, text, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

const game = inputFile('Game or domain to receive the recorded inputs (- for stdin)')
export const recordingInput = { ...source, game, plugins: pluginFile }
const create = z
  .strictObject(play)
  .omit({ trace: true })
  .extend({
    passThrough,
    step: text.describe('Fixed sampling interval (exclusive with --frequency)').optional(),
    frequency: recordingSchema.shape.step
      .unwrap()
      .options[1].shape.count.describe('Number of observations per window (exclusive with --step)')
      .optional(),
    window: text.describe('Duration of a --frequency window (default 1s)').optional(),
    samples: z
      .array(z.union([text, z.number()]))
      .max(4096)
      .describe('JSON array of elapsed times or clock instants')
      .optional(),
  })
function samplingStep({ step, frequency: count, window }: z.output<typeof create>) {
  if (step !== undefined && count !== undefined)
    reject('input.conflict', ['arguments', 'step'], '--step과 --frequency 중 하나만 지정하세요.')
  if (window !== undefined && count === undefined)
    reject(
      'input.required',
      ['arguments', 'frequency'],
      '--window를 사용하려면 --frequency를 지정하세요.',
    )
  if (count !== undefined)
    return frequency(
      count,
      window === undefined ? undefined : elapsed(window, undefined, ['arguments', 'window']),
    )
  return step === undefined ? undefined : elapsed(step, undefined, ['arguments', 'step'])
}
const frame = z.strictObject({
  tick: z.int().nonnegative(),
  state,
  outputs: eventFields.outputs,
  diagnostics: eventFields.diagnostics,
  changes: eventFields.changes.unwrap(),
  effects: eventFields.effects.unwrap(),
  decisions: eventFields.decisions.unwrap(),
  error: errorSchema.optional(),
})
const position = z.int().min(0).max(200000)

export async function recordingGame(env: Environment, file: string, plugins?: string, key = 'game') {
  const doc = await readOperand(env, file, key)
  if (doc.value && typeof doc.value === 'object' && 'kind' in doc.value && doc.value.kind === 'scenario')
    reject(
      'input.kind',
      ['arguments', key],
      '시나리오는 compile scenario --emit game으로 게임을 꺼내 지정하세요.',
    )
  return programSource(env, { file, plugins }, doc)
}
export async function recordingTarget(env: Environment, file: string, plugins?: string, key = 'game') {
  return (await recordingGame(env, file, plugins, key)).plan
}
function bind(
  doc: Awaited<ReturnType<typeof readSource>>,
  plan: Awaited<ReturnType<typeof recordingTarget>>,
) {
  return doc.interpret((value) => unwrap(plan.replay(value)))
}

// A failed input can leave another input on the very same tick. Count
// yielded frames, never time boundaries. Breaking also closes the simulation.
function page(plan: ReplayPlan, offset: number, limit: number, signal?: AbortSignal) {
  const frames: ReplayFrame[] = []
  let index = 0
  for (const item of plan) {
    checkCancelled(signal)
    if (index++ < offset) continue
    if (frames.length === limit) return { offset, next: offset + limit, frames }
    frames.push(item)
  }
  return { offset, next: null, frames }
}
function* checked(iterable: Iterable<ReplayFrame>, signal?: AbortSignal) {
  for (const entry of iterable) {
    checkCancelled(signal)
    yield entry
  }
}

export const recording: Resource = {
  kind: 'recording',
  aliases: ['recordings'],
  summary: 'Portable replay inputs, seed, horizon and sample times',
  schemas: { recording: recordingSchema },
  operations: [
    operation({
      ...readFile,
      verb: 'create',
      summary: 'Bind the source inputs and sample times without running the game',
      args: create,
      result: recordingSchema,
      async run({ env }, args) {
        const step = samplingStep(args)
        const { plan, inputs, seed, at, clock, diagnose } = await program(env, args)
        const samples = args.samples?.map((time, i) =>
          elapsed(String(time), clock, ['arguments', 'samples', i]),
        )
        const bound = located(diagnose, () => unwrap(plan.withInputs({ inputs, seed })))
        return unwrap(bound.replay({ through: at, step, samples })).ir
      },
    }),
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check recording structure and optionally bind to a game',
      args: z.strictObject({ ...recordingInput, game: game.optional(), passThrough }),
      result: z.union([
        recordingSchema,
        z.strictObject({
          valid: z.literal(true),
          linked: z.boolean(),
          through: z.number(),
          inputs: z.int(),
        }),
      ]),
      async run({ env }, args) {
        if (args.plugins && !args.game)
          reject('input.conflict', ['arguments', 'plugins'], '플러그인 선택을 적용할 게임을 지정하세요.')
        const doc = await readSource(env, args)
        const ir = args.game
          ? bind(doc, await recordingTarget(env, args.game, args.plugins)).ir
          : doc.interpret(recordingSchema.parse)
        return args.passThrough
          ? ir
          : { valid: true, linked: !!args.game, through: ir.through, inputs: ir.inputs.length }
      },
    }),
    operation({
      ...runFile,
      verb: 'replay',
      summary: 'Read a bounded page of engine frames including interruptions',
      args: z.strictObject({
        ...recordingInput,
        offset: position.describe('Zero-based frame index').optional(),
        limit: z.int().min(1).max(128).optional(),
      }),
      result: z.strictObject({
        offset: position,
        next: position.nullable(),
        frames: z.array(frame).max(128),
      }),
      async run({ env }, args) {
        const doc = await readSource(env, args)
        const plan = bind(doc, await recordingTarget(env, args.game, args.plugins))
        return page(plan, args.offset ?? 0, args.limit ?? 32, env.signal)
      },
    }),
    operation({
      ...runFile,
      verb: 'verify',
      summary: 'Compare the complete recording with an independent run or another game',
      args: z.strictObject({
        ...recordingInput,
        against: inputFile('Second game or domain (- for stdin)').optional(),
        againstPlugins: pluginFile,
      }),
      result: verification,
      async run({ env }, args) {
        if (args.againstPlugins && !args.against)
          reject('input.conflict', ['arguments', 'againstPlugins'], '비교할 선언을 함께 지정하세요.')
        const shared = args.against ? comparisonInputs(env) : env
        const doc = await readSource(shared, args)
        const first = await recordingTarget(shared, args.game, args.plugins)
        const left = bind(doc, first)
        const right = args.against
          ? bind(doc, await recordingTarget(shared, args.against, args.againstPlugins, 'against'))
          : replayFrames(first.ir, left.ir)
        return unwrap(compareReplays(checked(left, env.signal), checked(right, env.signal)))
      },
    }),
  ],
}
