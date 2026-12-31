import type { ActionEvent, Session } from '../../input/types.js'
import { boundary, fail, reject, type Failure, type Result } from './contracts.js'
import { bindHost, type HostEvent } from './host.js'
import type { AbilitySystem, Notice, TriggerOrigin } from './runtime.js'
import { tag } from './tags.js'

export type InputOutcome = Readonly<{
  kind: 'Activated' | 'Ended' | 'AbilityTriggerRejected' | 'AbilityCancellationRejected'
  commitVersion: number
  ability?: number
  activation?: number
  reason?: string
  failures: readonly string[]
}>

/** One attempted GAS transition. An input being held does not prove the ability activated. */
export type InputResponse = Readonly<
  Pick<
    ActionEvent,
    'scope' | 'generation' | 'player' | 'actionId' | 'lifetime' | 'sequence' | 'atUs'
  > & {
    systemId: number
    tag: string
    transition: 'Pressed' | 'Released' | 'Cancelled'
    outcomes: readonly InputOutcome[]
  }
>

export type InputBinding = Readonly<{
  /** Read committed events exactly once, in the session's order. A missing prefix closes this host. */
  drain(): Result<readonly InputResponse[]>
  cursor(): number
  close(): void
}>

// Ownership is local to the target. Distinct players/worlds may have identical tag names.
const attached = new WeakMap<AbilitySystem, Set<string>>()

/** Route a session's first effective press and last release to a single ability host.
 * Several actions can contribute to the same tag. Trigger and cancellation refusals
 * are collected from the ability system without inferring approval from Event.Input.
 */
export function bindInput(
  owner: AbilitySystem,
  source: Pick<Session, 'read' | 'scope' | 'generation' | 'player'>,
  mappings: Readonly<Record<string, string>>,
): Result<InputBinding> {
  return boundary(() => {
    const routes = new Map(Object.entries(mappings))
    const tags = new Map<string, Map<string, number>>()
    const leased = attached.get(owner) ?? new Set<string>()
    for (const value of routes.values()) {
      if (leased.has(tag(value))) reject('InputTagInUse')
      tags.set(value, new Map())
    }
    const activations = new Map<number, string>()
    let current: { tag: string; outcomes: InputOutcome[] } | undefined
    let cursor = 0
    let draining = false
    let closed = false
    let receive: (event: HostEvent) => void

    // Match only notices caused by this input. Changes of unrelated abilities
    // during an observer callback must not be reported against the current key.
    function observe(notice: Notice) {
      const kind = notice.tag
      if (
        kind !== 'Activated' &&
        kind !== 'AbilityTriggerRejected' &&
        kind !== 'Ended' &&
        kind !== 'AbilityCancellationRejected'
      )
        return
      const payload = notice.payload as {
        activation?: { id: number }
        ability?: { id: number }
        reason?: string
        trigger?: TriggerOrigin
        failures?: readonly Failure[]
      }
      const activation = payload.activation?.id
      const from = payload.trigger?.inputTag ?? (activation && activations.get(activation))
      if (kind === 'Ended' && activation !== undefined) activations.delete(activation)
      if (!current || current.tag !== from) return
      if (kind === 'Activated' && activation !== undefined) activations.set(activation, current.tag)
      current.outcomes.push({
        kind,
        commitVersion: notice.commitVersion,
        ...(activation !== undefined ? { activation } : {}),
        ...(payload.ability ? { ability: payload.ability.id } : {}),
        ...(payload.reason ? { reason: payload.reason } : {}),
        failures: payload.failures?.map((f) => f.code) ?? [],
      })
    }
    const host = bindHost(owner, (send) => {
      receive = send
      const watch = owner.observe(observe)
      if (watch.status !== 'Succeeded') fail(watch.failures[0]!.code)
      attached.set(owner, leased)
      for (const name of tags.keys()) leased.add(name)
      return () => {
        closed = true
        watch.value()
        for (const name of tags.keys()) leased.delete(name)
        tags.clear()
        activations.clear()
      }
    })
    if (host.status !== 'Succeeded') fail(host.failures[0]!.code)
    const close = host.value

    function dispatch(e: ActionEvent): InputResponse | undefined {
      const { actionId, lifetime, sequence, scope, generation, player, atUs } = e
      const mapped = routes.get(actionId)
      if (!mapped) return
      const held = tags.get(mapped)!
      let transition: InputResponse['transition']
      if (e.phase === 'triggered') {
        const first = held.size === 0
        held.set(actionId, lifetime)
        if (!first) return
        transition = 'Pressed'
      } else if (e.phase === 'completed' || e.phase === 'canceled') {
        if (held.get(actionId) !== lifetime) return
        held.delete(actionId)
        if (held.size) return
        transition = e.phase === 'completed' ? 'Released' : 'Cancelled'
      } else return

      const outcomes: InputOutcome[] = []
      current = { tag: mapped, outcomes }
      try {
        receive({ kind: transition, action: mapped })
      } finally {
        current = undefined
      }
      return {
        scope,
        generation,
        player,
        sequence,
        atUs,
        actionId,
        lifetime,
        systemId: owner.id,
        tag: mapped,
        transition,
        outcomes,
      }
    }

    return {
      cursor: () => cursor,
      close,
      drain() {
        return boundary(() => {
          if (closed) reject('InputClosed')
          if (draining) reject('InputBusy')
          draining = true
          try {
            const pending = source.read(cursor)
            if (!pending.ok) {
              close()
              reject(pending.error.code)
            }
            const responses: InputResponse[] = []
            for (const event of pending.value) {
              if (closed) break
              if (
                event.scope !== source.scope ||
                event.generation !== source.generation ||
                event.player !== source.player ||
                event.sequence !== cursor + 1
              ) {
                close()
                reject('InputStreamMismatch')
              }
              cursor = event.sequence
              const response = dispatch(event)
              if (response) responses.push(response)
            }
            return responses
          } finally {
            draining = false
          }
        })
      },
    }
  })
}
