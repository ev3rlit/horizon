import { z } from 'zod'
import {
  quantity,
  quantitySchema,
  rangeSchema,
  signalSchema,
  type GamePlan,
  type Simulation,
} from './core.js'
import { observeSignal, type SignalObservation } from './core-signals.js'
import { observationSource } from './observation-source.js'
import { passThrough, readFile } from './contracts.js'
import { sessionRef } from './journal.js'
import { locationSchema } from './locations.js'
import { atOrTick, author, exactPlay, tick, type Playback } from './program.js'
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

async function reader(call: Call, args: Playback & { signal: string }) {
  const { input, inspect, query } = await observationSource(call, args, args.signal, 'signal')
  function compile(plan: GamePlan) {
    return input.interpret((raw) => unwrap(observeSignal(plan, raw)))
  }
  return {
    inspect,
    compile,
    query: () =>
      query((plan) => {
        const observation = compile(plan)
        return (run: Simulation) => ({
          ...describe(observation),
          time: run.time,
          tick: run.tick,
          value: input.interpret(() => unwrap(observation.evaluate(run))),
        })
      }),
  }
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
      const { inspect, compile } = await reader(call, args)
      const { plan, session } = await inspect()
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
      const view = await reader(call, args)
      const reading = await view.query()
      if (args.emit === 'value') return reading.value
      if (args.emit === 'quantity') return quantity(reading.output.unit, reading.value)
      return reading
    },
  }),
]
