import { checkTree, freeze } from '../declarations.js'
import { compileGameResult, type SimulationOptions } from '../composition/simulation.js'
import { keyOf } from '../composition/plan.js'
import { attempt, issue, EngineFault, type SourcePath } from '../result.js'
import { networkSchema, type Field } from './schema.js'
import { createHost } from './server.js'
export * from './schema.js'
export * from './client.js'

export type Column = {
  name: string
  field: Field
  audience?: ReadonlySet<string>
  linear: boolean
  interval: number
  step?: number
}
function problem(code: string, path: SourcePath, field: string): never {
  throw new EngineFault(issue(code, { phase: 'compile', path, context: { field } }))
}
/** Only trusted rules run on the server. Remote callers can provide a
 * numeric payload to a named event on a single declared entity. They can
 * never supply a rule, a new entity or arbitrary component assignments. */
export function compileNetwork(document: unknown) {
  checkTree(document)
  const ir = freeze(networkSchema.parse(document))
  const compiled = compileGameResult(ir.game)
  if (!compiled.ok) throw new EngineFault({ ...compiled.error, path: ['game', ...compiled.error.path] })
  const game = compiled.value
  const fields = new Map<string, Column>()
  ir.fields.forEach((field, index) => {
    const path = ['fields', index],
      { signal, authority } = field,
      name = keyOf(signal)
    if (!signal.entity || !game.has(signal)) problem('network.signal', [...path, 'signal'], name)
    if (fields.has(name)) problem('network.duplicate', [...path, 'signal'], name)
    const column: Column = { name, field, linear: false, interval: 0 }
    const seen = new Set<string>()
    field.policies.forEach((policy, i) => {
      const location = [...path, 'policies', i]
      if (seen.has(policy.kind)) problem('network.policy', location, name)
      seen.add(policy.kind)
      switch (policy.kind) {
        case 'linear':
          column.linear = true
          break
        case 'rate':
          column.interval = Math.round(1e6 / policy.hz)
          break
        case 'quantize':
          column.step = policy.step
          break
        case 'visible': {
          const audience = new Set(policy.peers)
          if (
            audience.size !== policy.peers.length ||
            (authority.kind === 'client' && !audience.has(authority.peer))
          )
            problem('network.scope', location, name)
          column.audience = audience
        }
      }
    })
    fields.set(name, column)
  })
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
  return Object.freeze({
    ir,
    graph: game.graph,
    server: (session: string, options: SimulationOptions = {}) =>
      createHost(game, fields, session, options),
  })
}
export const compileNetworkResult = (source: unknown) =>
  attempt(() => compileNetwork(source), 'compile', 'network.invalid')
export type NetworkPlan = ReturnType<typeof compileNetwork>
export type NetworkHost = ReturnType<NetworkPlan['server']>

export * from './transport.js'

export * from './channel.js'
