import { z } from 'zod'
import { cue, replaySchema } from './core.js'
import { passThrough, readFile } from './contracts.js'
import { located, readSource, type SourceDocument } from './input.js'
import { elapsed } from './program.js'
import { reject, text, unwrap, type Environment } from './protocol.js'
import { recordingInput, recordingTarget } from './recordings.js'
import { operation } from './registry.js'

const { game, plugins } = recordingInput
const { event, entity, value } = replaySchema.element.shape
const add = z.strictObject({
  game,
  plugins,
  event,
  entity,
  value,
  at: text.describe('Elapsed seconds or duration for this input'),
  passThrough,
})

async function schedule(env: Environment, args: z.output<typeof add>, doc?: SourceDocument) {
  const at = elapsed(args.at)
  const previous = doc?.interpret(replaySchema.parse) ?? []
  const input = cue(at, args.event, args.value, args.entity)
  const plan = await recordingTarget(env, args.game, args.plugins)
  const bind = () => unwrap(plan.withInputs({ inputs: [...previous, input] })).ir.inputs
  if (!doc) return bind()
  // Errors in a new flag have an engine path in the combined replay, but
  // no byte range in the previous document. Never select its last row.
  return located(
    (error) =>
      doc
        .diagnose(error)
        .filter(
          ({ path }) => path[0] === 'inputs' && typeof path[1] === 'number' && path[1] < previous.length,
        ),
    bind,
  )
}

export const replayAuthoring = [
  operation({
    ...readFile,
    verb: 'create',
    summary: 'Bind one timed input to a game without starting it',
    args: add,
    result: replaySchema,
    run: ({ env }, args) => schedule(env, args),
  }),
  operation({
    ...readFile,
    verb: 'compose',
    summary: 'Append an input and validate the entire ordered replay against the game',
    args: add.extend(recordingInput),
    result: replaySchema,
    async run({ env }, args) {
      return schedule(env, args, await readSource(env, args))
    },
  }),
  operation({
    ...readFile,
    verb: 'validate',
    summary: 'Check input order and optionally link events, targets and values to a game',
    args: z.strictObject({ ...recordingInput, game: game.optional(), passThrough }),
    result: z.union([
      z.strictObject({ valid: z.literal(true), inputs: z.int(), linked: z.literal(true).optional() }),
      replaySchema,
    ]),
    async run({ env }, args) {
      if (args.plugins && !args.game)
        reject('input.conflict', ['arguments', 'plugins'], '플러그인 선택을 적용할 게임을 지정하세요.')
      const doc = await readSource(env, args)
      const rows = doc.interpret(replaySchema.parse)
      if (!args.game) return args.passThrough ? rows : { valid: true, inputs: rows.length }
      const plan = await recordingTarget(env, args.game, args.plugins)
      const inputs = located(doc.diagnose, () => unwrap(plan.withInputs({ inputs: rows }))).ir.inputs
      return args.passThrough ? inputs : { valid: true, linked: true, inputs: inputs.length }
    },
  }),
]
