import type { InputResponse } from 'everlight-engine/gameplay'
import type { InputSession } from './core.js'

/** The owner retains already committed outcomes. Reading them never drains a gameplay binding. */
export type InputResponses = () => readonly InputResponse[]

/** Correlate only retained, sampled action traces. Exclude user payloads, tags and free-form reasons. */
export function inputResponses(
  session: InputSession,
  trace: ReturnType<InputSession['trace']>,
  read: InputResponses,
) {
  const actions = new Map(
    trace
      .filter((entry) => entry.kind === 'action' && entry.sequence !== undefined)
      .map((entry) => [entry.sequence, entry]),
  )
  if (!actions.size) return []
  return read().flatMap((response) => {
    const { scope, generation, player, sequence, actionId, atUs, transition, outcomes } = response
    const event = actions.get(sequence)
    const phase = { Pressed: 'triggered', Released: 'completed', Cancelled: 'canceled' }[transition]
    if (
      !event ||
      session.scope !== scope ||
      session.generation !== generation ||
      session.player !== player ||
      event.actionId !== actionId ||
      event.atUs !== atUs ||
      event.phase !== phase
    )
      return []
    return [
      {
        scope,
        generation,
        player,
        sequence,
        actionId,
        atUs,
        transition,
        cut: event.cut,
        revision: event.revision,
        outcomes: outcomes.map(({ kind, commitVersion, failures }) => ({
          kind,
          commitVersion,
          failures: [...failures],
        })),
      },
    ]
  })
}
