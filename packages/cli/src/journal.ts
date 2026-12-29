import { z } from 'zod'
import type { BehaviorDecision, DomainPlan, SimulationOptions, StructuralChange } from './core.js'
import type { ActionValue } from './domains.js'
import { name, streamedEvent } from './protocol.js'

export const capacity = 512
export const position = z.int().nonnegative()
export const entry = streamedEvent.omit({ session: true })
export const sessionRef = z.strictObject({
  id: name,
  revision: z.string(),
  generation: z.int().positive(),
  latest: position,
})
export type Entry = z.output<typeof entry>
export type History = { latest: number; history: Entry[] }
export type Action =
  | 'created'
  | 'restarted'
  | 'imported'
  | 'stepped'
  | 'sent'
  | 'batched'
  | 'edited'
  | 'rolled-back'
  | 'acted'
  | 'decided'

/** Observers only stage data here. Publication of history and checkpoint is one CAS.
 * Sequence numbers are independent of game time (which can go backwards). */
export function journal(generation: number, previous?: History, domain?: DomainPlan) {
  const ring = previous?.history.slice() ?? []
  let cursor = 0,
    latest = previous?.latest ?? 0
  const ordered = () => ring.slice(cursor).concat(ring.slice(0, cursor))
  function append(event: string, data: Entry['data'], handling?: Entry['handling']) {
    const item = { sequence: ++latest, generation, event, data, ...(handling && { handling }) }
    if (ring.length < capacity) ring.push(item)
    else {
      ring[cursor] = item
      cursor = (cursor + 1) % capacity
    }
  }
  const observers: SimulationOptions = {
    onEmit: (output) => {
      append('output.' + output.name, output)
      if (domain)
        for (const pair of domain.present([output])) append('presentation.' + pair.route.kind, pair)
    },
    onEffect: (effect) => append('effect.' + effect.kind, effect),
    onChange: (trace) => append('change.' + trace.target, trace),
    onDecision: (decision) => append('decision.' + decision.kind, decision),
    onError: (diagnostic, handling) => append('diagnostic.' + diagnostic.code, diagnostic, handling),
  }
  return {
    observers,
    /** No permanent sequence numbers are exposed for an aborted candidate. */
    pending() {
      const events = ordered().filter((item) => item.generation === generation)
      return {
        ...diagnostics(events),
        outputs: events.filter((item) => item.event.startsWith('output.')).map((item) => item.data),
        omitted: latest - (previous?.latest ?? 0) - events.length,
      }
    },
    /** Record the accepted operation order, without copying component definitions
     * or representing intermediate states as independently visible snapshots. */
    edited(batch: readonly StructuralChange[], time: number) {
      for (const [index, change] of batch.entries()) {
        // Guards leave no entity operation, and the batch's actual effects
        // are already observed by the simulation above.
        if (change.kind === 'atRevision' || change.kind === 'requireLink' || change.kind === 'batch')
          continue
        if (change.kind === 'replaceFunction') {
          append('function.replace', { name: change.name, time, index, count: batch.length })
          continue
        }
        const entity =
          change.kind === 'spawn'
            ? change.entity.id
            : change.kind === 'store'
              ? change.target.entity
              : change.id
        const data: Entry['data'] = { entity, time, index, count: batch.length }
        switch (change.kind) {
          case 'store':
            data.component = change.target.component
            if (change.target.path) data.path = change.target.path
            break
          case 'attach':
            data.component = change.component.id
            break
          case 'detach':
            data.component = change.component
            break
          case 'connect':
            data.relation = change.relation.id
            data.to = change.relation.to
            break
          case 'disconnect':
          case 'updateLink':
            data.relation = change.relation
            if (change.to !== undefined) data.to = change.to
            break
        }
        append('entity.' + change.kind, data)
      }
    },
    selected(decision: BehaviorDecision) {
      const values = decision.attempts.flatMap(({ value }, index) =>
        value === undefined ? [] : [{ index, value }],
      )
      append('behavior.selected', {
        ...(values.length > 0 && { arguments: values }),
        entity: decision.entity,
        command: decision.receipt.command,
        attempts: decision.attempts.map((a) => a.command),
        checks: decision.checks.map((c) => c.matched),
      })
    },
    finish(
      action: Action,
      { time, tick }: { time: number; tick: number },
      { command, value, count }: { command?: string; value?: ActionValue; count?: number },
    ): History {
      append('session.' + action, {
        time,
        tick,
        ...(command && { command }),
        ...(count !== undefined && { count }),
        ...(value !== undefined && { value }),
      })
      return { latest, history: ordered() }
    },
  }
}

function diagnostics(events: Entry[]) {
  const entries = events.filter((item) => item.event.startsWith('diagnostic.'))
  const outcomes = entries.flatMap((item) => (item.handling ? [item.handling] : []))
  return {
    diagnostics: entries.map((item) => item.data),
    // Older v1 sessions did not store the observer's second argument.
    ...(outcomes.length > 0 && outcomes.length === entries.length && { diagnosticHandling: outcomes }),
  }
}

/** Point-in-time reads expose observations retained for the most recent commit.
 * Consumers needing an exact cursor across commands should use watch events. */
export function lastObservations(doc: History & { generation: number }, id: string, trace?: boolean) {
  const events = doc.history.filter((item) => item.generation === doc.generation)
  const select = (kind: string) =>
    events.filter((item) => item.event.startsWith(kind + '.')).map((item) => item.data)
  const affects = (event: Entry['data']) =>
    typeof event.target === 'string' && event.target.startsWith(id + '.')
  return {
    outputs: select('output').filter((output) => output.entity === id),
    ...diagnostics(events),
    omitted: doc.latest - doc.history.length,
    ...(trace && {
      changes: select('change').filter(affects),
      effects: select('effect').filter(affects),
      decisions: select('decision'),
    }),
  }
}
