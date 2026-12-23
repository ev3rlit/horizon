import { freeze } from '../declarations.js'
import { createManager } from '../worlds/manager.js'
import type { Operation, Request, WorldRef } from './schema.js'
import { current, type Session } from './state.js'
import { dispatch } from './tools.js'
import { invalid } from './data.js'
import type { SourcePath } from '../result.js'

// Remote clients see handles across frames. Never let a delayed write to
// A@generation land on its replacement, even in a nested operation group.
function pin(target: WorldRef, path: SourcePath) {
  if (target.generation === undefined) invalid('unpinned', [...path, 'target', 'generation'], target.id)
}
function pinOperation(operation: Operation, path: SourcePath) {
  if ('operations' in operation) {
    operation.operations.forEach((op, i) => pinOperation(op, [...path, 'operations', i]))
    return
  }
  if ('target' in operation) pin(operation.target, path)
  if (
    (operation.op === 'scene.post' || operation.op === 'scene.unload') &&
    operation.generation === undefined
  )
    invalid('unpinned', [...path, 'generation'], operation.placement)
}
function pinned(request: Request) {
  if (request.verb === 'execute') pinOperation(request.operation, ['operation'])
  if (request.verb === 'query' && 'target' in request.query) pin(request.query.target, ['query'])
  if (request.verb === 'apply' && 'target' in request.change) pin(request.change.target, ['change'])
}

export function manage(session: Session) {
  const live = current(session)
  return createManager(live, {
    slots: live.slots,
    describe() {
      const instances = Object.fromEntries(
        [...live.initial].map(([id, { generation }]) => [
          id,
          { generation, state: live.ir.instances[id].state },
        ]),
      )
      return freeze({ revision: live.revision, instances })
    },
    dispatch(request) {
      pinned(request)
      return dispatch(session, request)
    },
  })
}
