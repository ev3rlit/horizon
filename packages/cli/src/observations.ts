import { z } from 'zod'
import {
  compileGame,
  expressionSchema,
  conditionSchema,
  type GamePlan,
  type Observation,
  type Simulation,
} from './core.js'
import { folded, runFile } from './contracts.js'
import { assertSessionSource, inspectSession, reference } from './checkpoints.js'
import { entity } from './entities.js'
import { located, readOperand, type Diagnose } from './input.js'
import { sessionRef } from './journal.js'
import { author, entityId, play, program, simulate } from './program.js'
import { reject, text, unwrap } from './protocol.js'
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
const expression = text.describe('Engine expression or condition file (- for stdin)')
const inspect = z.strictObject({ ...play, expression }).omit({ trace: true })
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
    value: kind === 'formula' ? z.number() : z.boolean(),
  })
  return {
    kind,
    aliases: [kind + 's'],
    summary: 'A read-only ' + kind + ' scoped to an entity',
    schemas: { [kind]: schema },
    identifier: entityId,
    identifiers: entity.identifiers,
    operations: (['explain', 'query'] as const).map((verb) =>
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
        result: verb === 'query' ? result : description,
        async run({ command, env }, args) {
          assertSessionSource(command)
          const id = command.resource.id!
          if (args.expression === '-' && (args.stdin || args.file === '-'))
            reject(
              'input.conflict',
              ['arguments', 'expression'],
              '게임과 관찰식을 모두 표준 입력으로 읽을 수 없습니다.',
            )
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
            return inspectSession(env, command.context.session, (run, doc, revision) => ({
              ...project(compileGame(run.ir))(verb === 'query' ? run : undefined),
              session: reference(doc, revision),
            }))
          const data = await program(env, args)
          const observe = project(data.plan)
          if (verb === 'explain') return observe()
          return simulate(data, false, (run) => ({ observation: observe(run) })).observation
        },
      }),
    ),
  }
}
export const observations = [resource('formula'), resource('predicate')]
