import { z } from 'zod'
import { entityId, entityResult, inspectEntity, play, program, simulate } from './program.js'
import { assertSessionSource, readSession, inspectSession, reference } from './checkpoints.js'
import { lastObservations, sessionRef } from './journal.js'
import { reject } from './protocol.js'
import { watchEntities } from './watch.js'
import { entityRecipes } from './recipes.js'
import { operation, type Resource } from './registry.js'
import { entityQuery, queryOptions, page, selectEntities } from './query.js'

export const entity: Resource = {
  kind: 'entity',
  aliases: ['entities', 'ent'],
  identifier: entityId,
  async identifiers({ env, file, session, data, plugins }) {
    const game = session
      ? (await readSession(env, session)).value.checkpoint.game
      : file
        ? (await program(env, { file, data, plugins })).plan.ir
        : undefined
    return game?.entities.map((item) => item.id) ?? []
  },
  summary: 'An entity in a private game simulation',
  operations: [
    ...entityRecipes,
    watchEntities,
    operation({
      verb: 'get',
      summary: 'Query a game by component, predicate or relation',
      args: z.strictObject({ ...play, ...queryOptions }).omit({ trace: true }),
      session: 'optional',
      result: page.extend({ session: sessionRef.optional() }),
      permissions: ['read', 'filesystem', 'execute'],
      effect: 'read',
      async run({ env, command }, args) {
        assertSessionSource(command)
        const query = await entityQuery(env, args)
        if (command.context.session)
          return inspectSession(env, command.context.session, (run, doc, revision) => ({
            ...selectEntities(run, query, doc.domain?.bodies),
            session: reference(doc, revision),
          }))
        const data = await program(env, args)
        return simulate(data, false, (run) => ({
          page: selectEntities(
            run,
            query,
            data.kind === 'domain' ? data.ir.bodies : undefined,
            data.plan,
          ),
        })).page
      },
    }),
    operation({
      verb: 'inspect',
      summary: 'Replay and inspect one entity and its outputs',
      id: 'required',
      args: z.strictObject(play),
      session: 'optional',
      result: entityResult.extend({ session: sessionRef.optional() }),
      permissions: ['read', 'filesystem', 'execute'],
      effect: 'read',
      async run({ command, env }, args) {
        const id = command.resource.id!
        assertSessionSource(command)
        if (command.context.session)
          return inspectSession(env, command.context.session, (run, doc, revision) => ({
            ...inspectEntity(run, id),
            ...lastObservations(doc, id, args.trace),
            session: reference(doc, revision),
          }))
        const data = await program(env, args)
        if (!data.plan.ir.entities.some((entity) => entity.id === id))
          reject('entity.missing', ['resource', 'id'], '게임에 이 엔티티가 없습니다.', { id })
        return simulate(data, args.trace, (run) => inspectEntity(run, id), id)
      },
    }),
  ],
}
