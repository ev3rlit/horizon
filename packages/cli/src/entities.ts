import { z } from 'zod'
import { entityId, entityResult, inspectEntity, play, program, simulate } from './program.js'
import { reject } from './protocol.js'
import { operation, type Resource } from './registry.js'
import { entityQuery, queryOptions, page, selectEntities } from './query.js'

export const entity: Resource = {
  kind: 'entity',
  aliases: ['entities', 'ent'],
  identifier: entityId,
  summary: 'An entity in a private game simulation',
  operations: [
    operation({
      verb: 'get',
      summary: 'Query a game by component, predicate or relation',
      args: z.strictObject({ ...play, ...queryOptions }).omit({ trace: true }),
      result: page,
      permissions: ['read', 'filesystem', 'execute'],
      effect: 'read',
      async run({ env }, args) {
        const query = await entityQuery(env, args)
        const data = await program(env, args)
        return simulate(data, false, (run) => ({ page: selectEntities(run, query) })).page
      },
    }),
    operation({
      verb: 'inspect',
      summary: 'Replay and inspect one entity and its outputs',
      id: 'required',
      args: z.strictObject(play),
      result: entityResult,
      permissions: ['read', 'filesystem', 'execute'],
      effect: 'read',
      async run({ command, env }, args) {
        const id = command.resource.id!
        const data = await program(env, args)
        if (!data.plan.ir.entities.some((entity) => entity.id === id))
          reject('entity.missing', ['resource', 'id'], '게임에 이 엔티티가 없습니다.', { id })
        return simulate(data, args.trace, (run) => inspectEntity(run, id), id)
      },
    }),
  ],
}
