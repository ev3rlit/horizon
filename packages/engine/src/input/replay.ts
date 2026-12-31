import { checkTree, sameData } from '../declarations.js'
import { ok, type Result } from '../result.js'
import { allowedBindings, open } from './session.js'
import { valid } from '../device/catalog.js'
import { failure, schema, valueChannel, type Plan } from './plan.js'
import type { Recording, Options, ActionEvent, Session, Command } from './types.js'

/** Validate the recorded boundary before replay. Playback speed changes presentation only. */
export function replay(
  plan: Plan,
  recording: unknown,
  options: Options & { kind?: 'semantic' | 'raw'; throughUs?: number; speed?: number } = {},
): Result<ActionEvent[]> {
  try {
    checkTree(recording, 2_000_000)
    const data = recording as Recording
    const until = options.throughUs ?? data.throughUs
    if (
      data.version !== 1 ||
      !data.complete ||
      !Number.isSafeInteger(until) ||
      until < 0 ||
      until > data.throughUs ||
      !(Number.isFinite(options.speed ?? 1) && (options.speed ?? 1) > 0) ||
      !sameData(plan.document, data.document)
    )
      return failure('incomplete')
    if (
      (options.player ?? 'p1') !== data.player ||
      (options.scope ?? 'A') !== data.scope ||
      (options.generation ?? 1) !== data.generation
    )
      return failure('scope')
    const edits =
      options.kind === 'semantic' && data.actionSchemas
        ? data.actionSchemas
        : data.commands.flatMap((c) => (c.kind === 'edit' ? [c.document.actions] : []))
    const revisions = [
      plan.document.actions,
      ...edits.map((actions) => schema.shape.actions.parse(actions)),
    ]
    const events = data.events.filter((e) => e.atUs <= until)
    const held = new Map<string, number>()
    let last = -1
    for (const [i, event] of events.entries()) {
      const action = revisions[event.revision - 1]?.find((a) => a.id === event.actionId)
      if (
        !action ||
        !valid(valueChannel(action), event.after) ||
        !valid(valueChannel(action), event.before)
      )
        return failure('type')
      if (
        event.atUs < 0 ||
        !Number.isSafeInteger(event.lifetime) ||
        event.lifetime <= 0 ||
        event.sequence !== i + 1 ||
        event.scope !== data.scope ||
        event.player !== data.player ||
        event.generation !== data.generation ||
        event.atUs < last ||
        !Number.isSafeInteger(event.atUs)
      )
        return failure('incomplete')
      last = event.atUs
      if (event.phase === 'started') {
        if (held.has(event.actionId)) return failure('lifetime')
        held.set(event.actionId, event.lifetime)
      } else if (held.get(event.actionId) !== event.lifetime) return failure('lifetime')
      else if (event.phase === 'completed' || event.phase === 'canceled') held.delete(event.actionId)
      else if (!['triggered', 'ongoing'].includes(event.phase)) return failure('lifetime')
    }
    if (options.kind === 'semantic') return ok(structuredClone(events))
    // Provider revisions are evidence for raw evaluation only. The semantic
    // cursor uses the published events and its own live authorization.
    if (!data.bindings || (options.bindings && !sameData(options.bindings, data.bindings)))
      return failure('incomplete')
    // Recorded denials only restrict playback. The owner must still grant every injection.
    let denied: Extract<Command, { kind: 'advance' }>['denied']
    const result = open(plan, {
      ...options,
      ...(options.authorize
        ? {
            authorize: (q) =>
              !denied?.some(
                (d) =>
                  d.sourceId === q.sourceId &&
                  d.sourceEpoch === q.sourceEpoch &&
                  d.sequence === q.sequence &&
                  d.atUs === q.atUs,
              ) && options.authorize!(q),
          }
        : {}),
      bindings: data.bindings,
      seed: data.seed,
      slot: data.slot,
      record: true,
    })
    if (!result.ok) {
      if (!allowedBindings(data.bindings)) return failure('incomplete')
      return result
    }
    const s = result.value
    let closed = false
    for (const c of data.commands) {
      if (c.atUs > until && c.kind !== 'sample' && c.kind !== 'advance') continue
      if (closed) return failure('incomplete')
      if (c.kind === 'close') {
        if (Math.max(0, s.throughUs) !== c.atUs || c.atUs !== until) return failure('incomplete')
        s.close()
        closed = true
        continue
      }
      if (c.kind === 'advance') {
        denied = c.denied
        const advanced = s.advance(Math.min(until, c.atUs))
        denied = undefined
        if (!advanced.ok) return advanced
        if (c.atUs > until) break
        continue
      }
      const receipt =
        c.kind === 'sample'
          ? 'channel' in c.data
            ? c.injected
              ? s.injectRaw(c.data)
              : s.submit(c.data)
            : s.inject(c.data)
          : c.kind === 'bindings'
            ? s.commit(c.values, c.atUs)
            : c.kind === 'ack'
              ? s.ack(c.ordinal)
              : c.kind === 'block'
                ? s.block(c.channels, c.atUs)
                : c.kind === 'revoke'
                  ? s.revoke(c.sourceId, c.atUs)
                  : c.kind === 'pause'
                    ? s.setPaused(c.paused, c.atUs)
                    : c.kind === 'edit'
                      ? s.edit(c.document, s.revision)
                      : c.kind === 'gap'
                        ? s.gap(c.sourceId, c.sourceEpoch, c.atUs)
                        : c.kind === 'disconnect'
                          ? s.disconnect(c.sourceId, c.sourceEpoch, c.atUs)
                          : failure('incomplete')
      if (!receipt.ok) {
        if (c.kind === 'bindings' && ['input.schema', 'input.stale'].includes(receipt.error.code))
          return failure('incomplete')
        return receipt
      }
    }
    if (!closed && s.throughUs !== until) {
      const end = s.advance(until)
      if (!end.ok) return end
    }
    const output = s.recording().events
    return sameData(events, output) ? ok(output) : failure('incomplete')
  } catch {
    return failure('incomplete')
  }
}

/** A validated event cursor for a game consumer. Recheck the host grant on every drain. */
export function playback(
  plan: Plan,
  recording: unknown,
  options: Options & {
    authorizeReplay: (event: Readonly<ActionEvent>) => boolean
    throughUs?: number
  },
): Result<Pick<Session, 'scope' | 'player' | 'generation' | 'read'>> {
  const result = replay(plan, recording, { ...options, kind: 'semantic' })
  if (!result.ok) return result
  const events = result.value
  return ok({
    scope: options.scope ?? 'A',
    player: options.player ?? 'p1',
    generation: options.generation ?? 1,
    read(after = 0): Result<ActionEvent[]> {
      if (!Number.isSafeInteger(after) || after < 0 || after > events.length) return failure('cursor')
      const next = events.slice(after)
      try {
        for (const event of next)
          if (options.authorizeReplay(structuredClone(event)) !== true) return failure('forbidden')
      } catch {
        return failure('forbidden')
      }
      return ok(structuredClone(next))
    },
  })
}
