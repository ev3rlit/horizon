import { z } from 'zod'
import { expressionSchema, conditionSchema, type GamePlan, type Simulation } from './core.js'
import { authorObservations } from './expression-authoring.js'
import { folded, passThrough, readFile, runFile } from './contracts.js'
import { observationSource } from './observation-source.js'
import { entity } from './entities.js'
import { located, type Diagnose } from './input.js'
import { sessionRef } from './journal.js'
import { author, entityId, exactPlay, atOrTick, timeline, type Playback } from './program.js'
import { inputFile, unwrap } from './protocol.js'
import { operation, type Call, type Resource } from './registry.js'

const path = z.array(z.union([z.string(), z.number()]))
const metadata = z.strictObject({
  entity: entityId,
  folded,
  reads: z.array(z.string()),
  operations: z.array(
    z.strictObject({ id: z.string(), version: z.int(), path, parameters: z.array(z.string()) }),
  ),
  failures: z.array(z.strictObject({ code: z.string(), path })),
  session: sessionRef.optional(),
})
const expression = inputFile('Engine expression or condition file (- for stdin)')
const inspect = z
  .strictObject({ ...exactPlay, expression, emit: z.literal('value').optional(), passThrough })
  .omit({ trace: true })
const explain = z.strictObject({ ...author, expression })
type Kind = 'formula' | 'predicate'
async function reader(kind: Kind, call: Call, args: Playback & { expression: string }) {
  const { input, inspect, query } = await observationSource(call, args, args.expression, 'expression')
  const entity = call.command.resource.id!
  const diagnose: Diagnose = (error) =>
    error.code === 'observation.reference' && error.path[0] === 'entity' ? [] : input.diagnose(error)
  function compile(plan: GamePlan) {
    const { evaluate, ...details } = located(diagnose, () =>
      kind === 'formula'
        ? unwrap(plan.formula(entity, input.value))
        : unwrap(plan.predicate(entity, input.value)),
    )
    return {
      info: { kind, entity, ...details },
      read: (run: Simulation) => located(diagnose, () => unwrap<number | boolean>(evaluate(run))),
    }
  }
  return {
    async explain() {
      const { plan, session } = await inspect()
      const { info } = compile(plan)
      return session ? { ...info, session } : info
    },
    query: () =>
      query((plan) => {
        const { info, read } = compile(plan)
        return (run) => ({ ...info, time: run.time, value: read(run) })
      }),
  }
}

function resource(kind: Kind): Resource {
  const schema = kind === 'formula' ? expressionSchema : conditionSchema
  const description = metadata.extend({ kind: z.literal(kind), ir: schema })
  const result = description.extend({
    time: z.number(),
    tick: timeline.tick,
    value: kind === 'formula' ? z.number() : z.boolean(),
  })
  return {
    kind,
    aliases: [kind + 's'],
    summary: 'Compose a ' + kind + ' and evaluate it in the scope of an entity',
    schemas: { [kind]: schema },
    identifier: entityId,
    identifiers: entity.identifiers,
    operations: [
      ...authorObservations(kind),
      operation({
        ...readFile,
        verb: 'explain',
        id: 'required',
        session: 'optional',
        summary: 'Compile the ' + kind + ' and list reads, operations and potential failures',
        args: explain,
        result: description,
        async run(call, args) {
          return (await reader(kind, call, args)).explain()
        },
      }),
      operation({
        ...runFile,
        verb: 'query',
        id: 'required',
        session: 'optional',
        summary: 'Evaluate the ' + kind + ' at the selected simulation time',
        args: inspect,
        conditions: [atOrTick],
        result: z.union([result, result.shape.value]),
        async run(call, args) {
          const view = await reader(kind, call, args)
          const observation = await view.query()
          return args.emit === 'value' ? observation.value : observation
        },
      }),
    ],
  }
}
export const observations = [resource('formula'), resource('predicate')]
