import { z } from 'zod'
import {
  entityId,
  entityResult,
  inspectEntity,
  exactPlay,
  atOrTick,
  timeline,
  withTick,
  requireEntity,
} from './program.js'
import {
  assertSessionSource,
  inspectSession,
  inspectSubject,
  projectSource,
  reference,
} from './checkpoints.js'
import { exportEntity, identifiers } from './members.js'
import { sessionRef } from './journal.js'
import { watchEntities } from './watch.js'
import { entityRecipes, entitySchemas } from './entity-authoring.js'
import { operation, type Resource } from './registry.js'
import { entityQuery, queryOptions, page } from './query.js'
import { relationNames } from './related.js'

export const entity: Resource = {
  kind: 'entity',
  aliases: ['entities', 'ent'],
  identifier: entityId,
  schemas: entitySchemas,
  identifiers: identifiers((plan) => plan.ir.entities.map((row) => row.id)),
  suggestions: {
    named: identifiers((plan) => plan.ir.queries?.map((query) => query.id) ?? []),
    relation: identifiers(relationNames),
    include: identifiers(relationNames),
    relatedTo: identifiers((plan) => plan.ir.entities.map((row) => row.id)),
  },
  summary: 'An entity in a private game simulation',
  operations: [
    ...entityRecipes,
    exportEntity,
    watchEntities,
    operation({
      verb: 'get',
      summary: 'Query a game by component, predicate or relation',
      args: z.strictObject({ ...exactPlay, ...queryOptions }).omit({ trace: true }),
      session: 'optional',
      conditions: [atOrTick],
      result: page.extend({ tick: timeline.tick, session: sessionRef.optional() }),
      permissions: ['read', 'filesystem', 'execute'],
      effect: 'read',
      async run({ env, command }, args) {
        assertSessionSource(command)
        const select = await entityQuery(env, args)
        if (command.context.session)
          return inspectSession(env, command.context.session, (run, doc, revision) => ({
            ...select(run, doc.domain?.bodies),
            session: reference(doc, revision),
          }))
        const { page, tick } = await projectSource(env, args, (_model, data) => (run) => ({
          page: select(run, data?.kind === 'domain' ? data.ir.bodies : undefined, data?.plan),
        }))
        return withTick(page, tick)
      },
    }),
    operation({
      verb: 'inspect',
      summary: 'Replay and inspect one entity and its outputs',
      id: 'required',
      args: z.strictObject(exactPlay),
      conditions: [atOrTick],
      session: 'optional',
      result: entityResult.extend({ tick: timeline.tick, session: sessionRef.optional() }),
      permissions: ['read', 'filesystem', 'execute'],
      effect: 'read',
      run(call, args) {
        const id = call.command.resource.id!
        return inspectSubject(call, args, id, ({ ir }) => {
          requireEntity(ir, id)
          return (run) => inspectEntity(run, id)
        })
      },
    }),
  ],
}
