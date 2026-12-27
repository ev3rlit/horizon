import type { GamePlan } from '../composition/simulation.js'
import { acceptsArgument } from '../domains/schema.js'
import { linkSimultaneous } from '../gameplay/simultaneous.js'
import type { Network } from '../network/schema.js'
import { asIssue, issue, type SourcePath } from '../result.js'
import { rejectLink, type RoomDeclaration } from './definition.js'

type Policy = NonNullable<RoomDeclaration['timing']>

/** Resolve channel names once. Only granted domain actions can enter a timed batch. */
export function linkTiming(policy: Policy, path: SourcePath, game: GamePlan, network: Network) {
  const grants = new Set(network.grants?.map((g) => g.action))
  const commands = new Map(network.commands?.map((c) => [c.id, c]))
  const seats = new Map<string, SourcePath>()
  const channels = new Map<string, SourcePath>()
  const names = new Map<string, SourcePath>()
  function unique(map: Map<string, SourcePath>, key: string, at: SourcePath) {
    const other = map.get(key)
    if (other) rejectLink('conflict', other, issue('hosting.conflict', { phase: 'compile', path: at }))
    map.set(key, at)
  }
  function action(key: string, at: SourcePath) {
    unique(channels, key, at)
    const command = commands.get(key)
    if (!command || !grants.has(key)) rejectLink('invalid', at)
    return command
  }
  policy.seats.forEach((seat, i) => unique(seats, seat, [...path, 'seats', i]))
  const levels = new Map(
    policy.levels.map((level, i) => {
      const at = [...path, 'levels', i]
      const op = action(level.action, [...at, 'action'])
      if (!op.input || !acceptsArgument(op.input, level.neutral))
        rejectLink('invalid', [...at, 'neutral'])
      return [level.action, level] as const
    }),
  )
  const groups = policy.simultaneous.map((group, i) => {
    const at = [...path, 'simultaneous', i]
    const origin = [...at, 'resolve']
    unique(names, group.resolve, origin)
    const ops = group.actions.map((name, j) => action(name, [...at, 'actions', j]))
    if ([...commands.values()].some((c) => grants.has(c.id) && c.event === group.resolve))
      rejectLink('unsupported', origin)
    // A second name for a grouped event would enable a sequential attack
    // that bypasses the shared pre-impact state.
    for (const op of commands.values())
      if (grants.has(op.id) && ops.some((grouped) => grouped.event === op.event && grouped.id !== op.id))
        rejectLink('conflict', origin, undefined, { action: op.id })
    let resolve
    try {
      resolve = linkSimultaneous(
        game,
        group.resolve,
        ops.map((o) => o.event),
      )
    } catch (error) {
      rejectLink('invalid', origin, asIssue(error))
    }
    for (const [j, op] of ops.entries()) {
      const target = resolve.target(op.event)
      // A multi-target sweep needs an authored rule for every possible hit.
      if (
        !target ||
        op.input ||
        (op.kind === 'command'
          ? op.entity !== target
          : network.bodies?.some((b) => b.layer === op.layer && b.entity !== target))
      )
        rejectLink('unsupported', [...at, 'actions', j])
    }
    return { resolve, actions: new Set(group.actions) }
  })
  const byAction = new Map<string, string>()
  for (const id of levels.keys()) byAction.set(id, 'level:' + id)
  for (const [i, group] of groups.entries())
    for (const id of group.actions) byAction.set(id, 'group:' + i)
  return { policy, levels, groups, channel: (id: string) => byAction.get(id) }
}
