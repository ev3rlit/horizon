import { z } from 'zod'
import {
  compileGame,
  quantity,
  quantitySchema,
  rangeSchema,
  signalSchema,
  type GamePlan,
  type Simulation,
} from './core.js'
import { observeSignal, type SignalObservation } from './core-signals.js'
import { assertSessionSource, inspectSession, projectSource, reference } from './checkpoints.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, inputPath, readOperand, type Source } from './input.js'
import { sessionRef } from './journal.js'
import { locationSchema } from './locations.js'
import { inspectPlan } from './plan-source.js'
import { atOrTick, author, exactPlay, tick } from './program.js'
import { inputFile, unwrap } from './protocol.js'
import { operation, type Call } from './registry.js'

const signal = inputFile('Signal pipeline reading published outputs (- for stdin)')
const { space, clock } = signalSchema.shape.source.shape
const { path } = locationSchema.shape
const description = z.strictObject({
  ir: signalSchema,
  reads: z.array(z.string()),
  output: rangeSchema,
  space,
  clock,
  origin: z.strictObject({ unit: path, space: path }),
  session: sessionRef.optional(),
})

function describe({ evaluate, ...info }: SignalObservation) {
  return info
}

async function reader({ command, env }: Call, args: Source & { signal: string }) {
  assertSessionSource(command)
  if (!command.context.session) inputPath(args)
  const files = comparisonInputs(env)
  const input = await readOperand(files, args.signal, 'signal')
  function compile(plan: GamePlan) {
    return input.interpret((raw) => unwrap(observeSignal(plan, raw)))
  }
  function bind(plan: GamePlan) {
    const observation = compile(plan)
    return (run: Simulation) => ({
      observation: {
        ...describe(observation),
        time: run.time,
        tick: run.tick,
        value: input.interpret(() => unwrap(observation.evaluate(run))),
      },
    })
  }
  return { files, compile, bind }
}

export const signalObservations = [
  operation({
    ...readFile,
    verb: 'describe',
    session: 'optional',
    summary: 'Check a signal against published outputs and list its reads, range and clock',
    args: z.strictObject({ ...author, signal, emit: z.literal('range').optional(), passThrough }),
    result: z.union([description, rangeSchema]),
    async run(call, args) {
      const { files, compile } = await reader(call, args)
      const { plan, session } = await inspectPlan(files, args, call.command.context.session)
      const info = describe(compile(plan))
      if (args.emit === 'range') return info.output
      return session ? { ...info, session } : info
    },
  }),
  operation({
    effect: 'read',
    permissions: ['read', 'filesystem', 'execute'],
    verb: 'query',
    session: 'optional',
    summary: 'Read a signal from a replay, snapshot or session without wiring a receiver',
    args: z
      .strictObject({
        ...exactPlay,
        signal,
        emit: z.enum(['quantity', 'value']).optional(),
        passThrough,
      })
      .omit({ trace: true }),
    conditions: [atOrTick],
    result: z.union([
      description.extend({ time: z.number(), tick, value: z.number() }),
      quantitySchema,
      z.number(),
    ]),
    async run(call, args) {
      const { files, bind } = await reader(call, args)
      const session = call.command.context.session
      const reading = session
        ? await inspectSession(files, session, (run, doc, revision) => ({
            ...bind(compileGame(run.ir))(run).observation,
            session: reference(doc, revision),
          }))
        : (await projectSource(files, args, (ir, program) => bind(program?.plan ?? compileGame(ir))))
            .observation
      if (args.emit === 'value') return reading.value
      if (args.emit === 'quantity') return quantity(reading.output.unit, reading.value)
      return reading
    },
  }),
]
