import { z } from 'zod'
import {
  behavior,
  behaviorSchema,
  compileBehavior,
  compileDomain,
  compileNavigation,
  navigateSchema,
  perform,
  selector,
  type Simulation,
} from './core.js'
import { assertSessionSource, inspectSession, reference } from './checkpoints.js'
import { passThrough, readFile, runFile } from './contracts.js'
import { argument } from './domains.js'
import { entity } from './entities.js'
import { inputPath, located, readOperand, readSource, source, type Diagnose } from './input.js'
import { sessionRef } from './journal.js'
import { entityId, exactPlay, atOrTick, timeline, withTick, program, simulate } from './program.js'
import { reject, inputFile, unwrap } from './protocol.js'
import { operation, type Resource } from './registry.js'

export const route = z.strictObject({
  cost: z.number(),
  waypoints: z.array(z.uint32()),
  passages: z.array(z.uint32()),
  commands: z.array(entityId),
})
const info = z.strictObject({
  entity: entityId,
  ir: navigateSchema,
  reads: z.array(z.string()),
  commands: z.array(entityId),
  session: sessionRef.optional(),
})
const navigation = inputFile('Navigation declaration with a map, origin and destination (- for stdin)')
const query = z
  .strictObject({ ...exactPlay, navigation })
  .omit({ trace: true, data: true, plugins: true })
const explain = z.strictObject({ ...source, navigation })

// The entity ID belongs to the command. A navigation file contains only
// its map, origin and destination, so it cannot locate a missing entity.
function routeLocations(input: { diagnose: Diagnose }): Diagnose {
  return (error) => (error.code === 'behavior.entity' ? [] : input.diagnose(error))
}

function report(id: string, plan: ReturnType<typeof compileNavigation>, run?: Simulation) {
  const { ir, reads, commands } = plan
  const description = { entity: id, ir, reads, commands }
  return run ? { ...description, time: run.time, route: unwrap(plan.find(run)) } : description
}

export const routes: Resource = {
  kind: 'route',
  aliases: ['routes'],
  summary: 'A read-only route through domain commands',
  schemas: { navigate: navigateSchema, navigation: navigateSchema.shape.map },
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
          ? 'Find a route without moving the entity'
          : 'List route dependencies, available commands and topology',
      args: verb === 'query' ? query : explain,
      conditions: verb === 'query' ? [atOrTick] : undefined,
      result: verb === 'query' ? info.extend({ time: z.number(), tick: timeline.tick, route }) : info,
      async run({ command, env }, args) {
        assertSessionSource(command)
        if (!command.context.session) inputPath(args)
        const id = command.resource.id!
        const navigation = await readOperand(env, args.navigation, 'navigation')
        const diagnose = routeLocations(navigation)
        if (command.context.session)
          return inspectSession(env, command.context.session, (run, doc, revision, domain) => {
            if (!domain) reject('session.domain', ['context', 'session'], '도메인 세션이 필요합니다.')
            return {
              ...located(diagnose, () =>
                report(
                  id,
                  compileNavigation(navigation.value, domain, id),
                  verb === 'query' ? run : undefined,
                ),
              ),
              session: reference(doc, revision),
            }
          })
        const data = await program(env, args, 'domain')
        if (data.kind !== 'domain') reject('input.kind', ['kind'], '도메인 선언이 필요합니다.')
        const plan = located(diagnose, () => compileNavigation(navigation.value, data.domain, id))
        if (verb === 'explain') return report(id, plan)
        const { result, tick } = simulate(data, args, (run) => ({
          result: located(diagnose, () => report(id, plan, run)),
        }))
        return withTick(result, tick)
      },
    }),
  ),
}

export const composeBehavior = operation({
  ...readFile,
  verb: 'compose',
  id: 'required',
  summary: 'Build a behavior from a route and an optional command on arrival',
  args: z.strictObject({
    ...source,
    domain: inputFile('Domain with commands for this behavior (- for stdin)'),
    otherwise: entityId.describe('Action when already at the destination').optional(),
    otherwiseValue: argument,
    passThrough,
  }),
  result: behaviorSchema,
  async run({ command, env }, args) {
    const id = command.resource.id!
    if (args.otherwiseValue !== undefined && !args.otherwise)
      reject('input.required', ['arguments', 'otherwise'], '도착 명령을 지정하세요.')
    inputPath(args)
    const domain = (await readOperand(env, args.domain, 'domain')).interpret(compileDomain)
    const input = await readSource(env, args)
    const { ir } = located(routeLocations(input), () => compileNavigation(input.value, domain, id))
    const tree = args.otherwise ? selector(ir, perform(args.otherwise, args.otherwiseValue)) : ir
    return compileBehavior(behavior(id, tree), domain).ir
  },
})
