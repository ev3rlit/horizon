import { freeze, sameData } from '../declarations.js'
import type { GamePlan } from '../composition/simulation.js'
import { EngineFault, issue, ok, err, type Result, type SourcePath } from '../result.js'
import { linkDomain } from '../domains/execution.js'
import { acceptsArgument } from '../domains/schema.js'
import type { ActionRequest, GrantedAction, Network, Receipt, WriteRequest } from './schema.js'

type Authorization = { action: GrantedAction; publicCodes: ReadonlySet<string> }
function invalid(code: string, path: SourcePath, action: string): never {
  throw new EngineFault(issue(code, { phase: 'compile', path, context: { action } }))
}
export function deny(code: string): never {
  throw new EngineFault(issue(code, { kind: 'rejection' }))
}

/** Resolve each host grant to a checked domain command. The projection
 * contains only the public id and argument shape, never targets or defaults. */
export function bindActions(game: GamePlan, ir: Network) {
  const { commands = [], bodies = [], grants = [] } = ir
  const domain =
    commands.length || bodies.length
      ? linkDomain(game, { commands, bodies, bindings: [], routes: [] })
      : undefined
  const known = new Map(commands.map((op) => [op.id, op]))
  const permissions = new Map<string, Map<string, Authorization>>()
  const enabled = new Set<string>()
  for (const [i, grant] of grants.entries()) {
    const { peer, action: id } = grant
    const command = known.get(id)
    if (!command) invalid('network.action', ['grants', i, 'action'], id)
    const rights = permissions.get(peer) ?? new Map<string, Authorization>()
    if (rights.has(id)) invalid('network.duplicateGrant', ['grants', i, 'action'], id)
    const publicCodes = new Set<string>()
    for (const [j, code] of grant.rejections.entries()) {
      if (publicCodes.has(code))
        invalid('network.duplicateRejection', ['grants', i, 'rejections', j], id)
      publicCodes.add(code)
    }
    const action = freeze({ id, ...(command.input && { input: command.input }) })
    rights.set(id, { action, publicCodes })
    enabled.add(id)
    permissions.set(peer, rights)
  }
  // A second, unconstrained entry to the very same event could bypass
  // the action's contact test or its declared argument bounds.
  const direct = new Map<string, number>()
  for (const [i, { authority, signal }] of ir.fields.entries()) {
    if (authority.kind === 'client') direct.set(authority.event + '.' + signal.entity, i)
  }
  if (direct.size)
    for (const id of enabled) {
      const op = known.get(id)!
      const check = (entity: string) => {
        const i = direct.get(op.event + '.' + entity)
        if (i !== undefined) invalid('network.actionConflict', ['fields', i, 'authority', 'event'], id)
      }
      if (op.kind === 'sweep') {
        for (const body of bodies) if (body.layer === op.layer) check(body.entity)
      } else if (op.entity) check(op.entity)
      else for (const entity of game.ir.entities) check(entity.id)
    }
  const lists = new Map(
    [...permissions].map(([peer, actions]) => [
      peer,
      freeze([...actions.values()].map((a) => a.action)),
    ]),
  )
  return {
    connect: domain?.connect,
    list: (peer: string) => lists.get(peer),
    authorize(peer: string, request: Pick<ActionRequest, 'id' | 'value'>) {
      const right = permissions.get(peer)?.get(request.id)
      if (!right) deny('network.authority')
      if (!acceptsArgument(right.action.input, request.value)) deny('network.argument')
      return right.publicCodes
    },
  }
}
export type Actions = ReturnType<typeof bindActions>

export function sameWrite(a: WriteRequest, b: WriteRequest) {
  return (
    sameData(a.value, b.value) &&
    (a.kind === 'command'
      ? b.kind === 'command' && a.field === b.field
      : b.kind === 'act' && a.id === b.id)
  )
}

/** Legacy field commands expose their stable error codes. Named actions
 * start private and may disclose only explicitly selected rejections. */
export function publicOutcome(
  result: Result<unknown>,
  publicCodes?: ReadonlySet<string>,
): Receipt['result'] {
  if (result.ok) return ok(true as const)
  const { kind, code, phase, context } = result.error
  const visible = !publicCodes || (kind === 'rejection' && publicCodes.has(code))
  const key = visible ? code : kind === 'rejection' ? 'network.actionRejected' : 'network.actionFailed'
  return err(
    issue(key, {
      kind,
      phase,
      context:
        context.committed === true
          ? { committed: true }
          : publicCodes && context.committed === false
            ? { committed: false }
            : {},
    }),
  )
}
