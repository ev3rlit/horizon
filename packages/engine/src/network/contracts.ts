import { EngineFault, issue, type SourcePath } from '../result.js'
import { keyOf } from '../composition/plan.js'
import type { GamePlan } from '../composition/simulation.js'
import type { Field, Network, Policy } from './schema.js'
import type { Column } from './index.js'

export function problem(code: string, path: SourcePath, field: string): never {
  throw new EngineFault(issue(code, { phase: 'compile', path, context: { field } }))
}

// Use the same policy checker and unit conversions for a host and its plugins.
function bind(field: Field, path: SourcePath, name: string) {
  const authority = field.authority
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

  return { ...column, path }
}
function sameAudience(a?: ReadonlySet<string>, b?: ReadonlySet<string>) {
  if (!a || !b) return a === b
  return a.size === b.size && [...a].every((peer) => b.has(peer))
}
function policyPath(field: Field, path: SourcePath, kind: Policy['kind']) {
  const index = field.policies.findIndex((p) => p.kind === kind)
  return index < 0 ? [...path, 'policies'] : [...path, 'policies', index]
}

export function bindFields(game: GamePlan, ir: Network) {
  const fields = new Map<string, ReturnType<typeof bind>>()
  for (const [index, field] of ir.fields.entries()) {
    const path = ['fields', index],
      { signal } = field,
      name = keyOf(signal)
    const sampled = game.hasSample(signal)
    if (sampled && field.authority.kind !== 'server')
      problem('network.readonly', [...path, 'authority'], name)
    if (!signal.entity || (!game.has(signal) && !sampled))
      problem('network.signal', [...path, 'signal'], name)
    if (fields.has(name)) problem('network.duplicate', [...path, 'signal'], name)
    fields.set(name, bind(field, path, name))
  }
  const ids = new Set<string>()
  for (const [i, contract] of (ir.contracts ?? []).entries()) {
    const { id, version } = contract
    if (ids.has(id)) problem('network.duplicateContract', ['contracts', i, 'id'], id)
    ids.add(id)
    const seen = new Set<string>()
    for (const [j, request] of contract.fields.entries()) {
      const name = keyOf(request.signal)
      const at = ['contracts', i, 'fields', j]
      if (!request.signal.entity || (!game.has(request.signal) && !game.hasSample(request.signal)))
        problem('network.signal', [...at, 'signal'], name)
      if (seen.has(name)) problem('network.duplicate', [...at, 'signal'], name)
      seen.add(name)
      const context = { id, version, field: name }
      const conflict = (code: string, path: SourcePath, required: SourcePath): never => {
        const cause = issue('network.contract', { phase: 'compile', path: required, context })
        throw new EngineFault(issue(code, { phase: 'compile', path, context, cause }))
      }
      const host = fields.get(name)
      if (request.kind === 'localOnly') {
        if (host) conflict('network.localOnly', [...host.path, 'signal'], [...at, 'signal'])
        continue
      }
      const needed = bind(request, at, name)
      if (!host)
        throw new EngineFault(
          issue('network.missingReplication', { phase: 'compile', context, path: [...at, 'signal'] }),
        )
      const { path } = host
      const writer = host.field.authority,
        expected = request.authority
      if (
        writer.kind !== expected.kind ||
        (writer.kind === 'client' &&
          expected.kind === 'client' &&
          (writer.peer !== expected.peer || writer.event !== expected.event))
      )
        conflict('network.contractAuthority', [...path, 'authority'], [...at, 'authority'])
      if (!sameAudience(needed.audience, host.audience))
        conflict(
          'network.contractScope',
          policyPath(host.field, path, 'visible'),
          policyPath(request, at, 'visible'),
        )
      for (const [index, policy] of request.policies.entries()) {
        if (policy.kind === 'visible') continue
        const actual = host.field.policies.find((p) => p.kind === policy.kind)
        if (
          !actual ||
          (policy.kind === 'quantize' && actual.kind === 'quantize' && policy.step !== actual.step) ||
          (policy.kind === 'rate' && actual.kind === 'rate' && policy.hz !== actual.hz)
        )
          conflict('network.contractPolicy', policyPath(host.field, path, policy.kind), [
            ...at,
            'policies',
            index,
          ])
      }
    }
  }
  return fields
}
