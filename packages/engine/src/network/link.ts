import { checkGameTree } from '../composition/game-tree.js'
import { freeze } from '../declarations.js'
import type { CompileOptions } from '../composition/algebra.js'
import { compileGameResult } from '../composition/game-compiler.js'
import { keyOf } from '../composition/plan.js'
import { EngineFault } from '../result.js'
import { bindFields, problem } from './contracts.js'
import { networkSchema } from './schema.js'
import { bindActions } from './actions.js'
import type { RoomPlan } from './room-state.js'
export function linkNetwork(document: unknown, options?: CompileOptions): RoomPlan {
  const ir = readNetwork(document)
  const compiled = compileGameResult(ir.game, options)
  if (!compiled.ok) throw new EngineFault({ ...compiled.error, path: ['game', ...compiled.error.path] })
  return bindNetwork(compiled.value, ir)
}

export function readNetwork(document: unknown): RoomPlan['ir'] {
  checkGameTree(document)
  return freeze(networkSchema.parse(document))
}

// Internal callers may reuse a linked world plan after checking that
// the normalized game declaration and compile options match the policy.
export function bindNetwork(game: RoomPlan['game'], ir: RoomPlan['ir']): RoomPlan {
  const fields = bindFields(game, ir)
  const actions = bindActions(game, ir)
  ir.fields.forEach(({ signal, authority }, i) => {
    if (authority.kind === 'server') return
    const path = ['fields', i, 'authority'],
      name = keyOf(signal)
    const rules = game.graph.rules.filter(
      (rule) =>
        rule.entity === signal.entity &&
        rule.trigger.kind === 'event' &&
        rule.trigger.name === authority.event,
    )
    if (!rules.length) problem('network.event', [...path, 'event'], name)
    if (game.fieldsFor(authority.event)) problem('network.payload', [...path, 'event'], name)
    const writes = new Set(rules.flatMap((rule) => rule.writes))
    if (!writes.has(name)) problem('network.write', path, name)
    for (const target of writes) {
      const targetPolicy = fields.get(target)?.field.authority
      if (
        targetPolicy?.kind !== 'client' ||
        targetPolicy.peer !== authority.peer ||
        targetPolicy.event !== authority.event ||
        fields.get(target)?.field.signal.entity !== signal.entity
      )
        problem('network.write', path, target)
    }
  })
  return { ir, game, fields, actions }
}
