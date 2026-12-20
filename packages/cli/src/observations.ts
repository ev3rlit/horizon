import { z } from 'zod'
import {
  compileGame,
  expressionSchema,
  conditionSchema,
  type GamePlan,
  type Observation,
  type Simulation,
} from './core.js'
import { authorObservations } from './expression-authoring.js'
import { folded, passThrough, runFile } from './contracts.js'
import { assertSessionSource, inspectSession, projectSource, reference } from './checkpoints.js'
import { entity } from './entities.js'
import { comparisonInputs, inputPath, located, readOperand, type Diagnose } from './input.js'
import { sessionRef } from './journal.js'
import { inspectPlan } from './plan-source.js'
import { author, entityId, exactPlay, atOrTick, timeline, withTick } from './program.js'
import { inputFile, unwrap } from './protocol.js'
import { operation, type Resource } from './registry.js'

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
function compile(kind: Kind, plan: GamePlan, id: string, raw: unknown) {
  return kind === 'formula' ? unwrap(plan.formula(id, raw)) : unwrap(plan.predicate(id, raw))
}
function describe(
  kind: Kind,
  id: string,
  observation: Observation<number> | Observation<boolean>,
  run?: Simulation,
) {
  const { evaluate, ...details } = observation
  const info = { kind, entity: id, ...details }
  if (!run) return info
  return { ...info, time: run.time, value: unwrap<number | boolean>(evaluate(run)) }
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
      ...(['explain', 'query'] as const).map((verb) =>
        operation({
          ...runFile,
          verb,
          id: 'required',
          session: 'optional',
          summary:
            verb === 'query'
              ? 'Evaluate the ' + kind + ' at the selected simulation time'
              : 'Compile the ' + kind + ' and list reads, operations and potential failures',
          args: verb === 'query' ? inspect : explain,
          conditions: verb === 'query' ? [atOrTick] : undefined,
          result: verb === 'query' ? z.union([result, result.shape.value]) : description,
          async run({ command, env: host }, args) {
            assertSessionSource(command)
            const env = comparisonInputs(host)
            const valueOnly = 'emit' in args && args.emit === 'value'
            const id = command.resource.id!
            if (!command.context.session) inputPath(args)
            const input = await readOperand(env, args.expression, 'expression')
            const diagnose: Diagnose = (error) =>
              error.code === 'observation.reference' && error.path[0] === 'entity'
                ? []
                : input.diagnose(error)
            function project(plan: GamePlan) {
              const observation = located(diagnose, () => compile(kind, plan, id, input.value))
              return (run?: Simulation) => located(diagnose, () => describe(kind, id, observation, run))
            }
            if (command.context.session)
              return inspectSession(env, command.context.session, (run, doc, revision) => {
                const view = project(compileGame(run.ir))(verb === 'query' ? run : undefined)
                return valueOnly && 'value' in view
                  ? view.value
                  : { ...view, session: reference(doc, revision) }
              })
            if (verb === 'explain') return project((await inspectPlan(env, args)).plan)()
            const { observation, tick } = await projectSource(env, args, (ir, data) => {
              const observe = project(data?.plan ?? compileGame(ir))
              return (run) => ({ observation: observe(run) })
            })
            return valueOnly && 'value' in observation ? observation.value : withTick(observation, tick)
          },
        }),
      ),
    ],
  }
}
export const observations = [resource('formula'), resource('predicate')]
