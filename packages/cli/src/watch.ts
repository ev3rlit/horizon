import { z } from 'zod'
import { asIssue, EngineFault, milliseconds, ok, runTask, task, timeout, using } from './core.js'
import { readSession, sessionFile } from './checkpoints.js'
import { capacity, position, type Entry } from './journal.js'
import {
  bindEnvironment,
  name,
  ObservedFailure,
  reject,
  streamedEvent,
  type SessionEvent,
  type Subscription,
} from './protocol.js'
import { operation } from './registry.js'

const filter = z
  .string()
  .max(256)
  .regex(/^(?:\*|[a-zA-Z][a-zA-Z0-9_-]*(?:\.[a-zA-Z0-9_-]+)*(?:\.\*)?)$/)
function matches(pattern: string | undefined, event: string) {
  if (!pattern || pattern === '*') return true
  return pattern.endsWith('.*') ? event.startsWith(pattern.slice(0, -1)) : pattern === event
}
const report = z.strictObject({
  session: name,
  cursor: position,
  latest: position,
  earliest: position,
  events: z.array(streamedEvent).max(capacity),
})
type Report = z.output<typeof report>

function belongsToEntity({ event, data }: Entry, id?: string) {
  if (event.startsWith('change.') || event.startsWith('effect.')) {
    return typeof data.target === 'string' && (!id || data.target.startsWith(id + '.'))
  }
  if (event.startsWith('entity.') || event.startsWith('output.') || event === 'behavior.selected') {
    return typeof data.entity === 'string' && (!id || data.entity === id)
  }
  return false
}

function watch(subject: 'event' | 'entity') {
  return operation({
    ...(subject === 'entity' && { id: 'optional' as const }),
    verb: 'watch',
    session: 'required',
    stream: true,
    effect: 'read',
    permissions: ['read', 'filesystem'],
    summary:
      subject === 'entity'
        ? 'Follow component changes, effects, outputs and edits for one or all entity IDs'
        : 'Read committed observations in order or follow until the limit or deadline',
    args: z.strictObject({
      after: position
        .describe('Exclusive sequence cursor, defaults to the oldest retained event')
        .optional(),
      filter: filter.describe('Exact event or prefix ending in .*, for example output.*').optional(),
      limit: z.int().min(1).max(capacity).describe('Maximum matching events, up to 512').optional(),
      follow: z.boolean().describe('Wait for new commits under the timeout budget').optional(),
    }),
    result: report,
    async run({ env, command }, args) {
      const session = command.context.session!,
        limit = args.limit ?? capacity
      const events: SessionEvent[] = []
      let cursor = args.after,
        latest = 0,
        earliest = 0
      const snapshot = () => ({ session, cursor: cursor ?? 0, latest, earliest, events: events.slice() })
      if (args.follow && !env.subscribeFile)
        reject('watch.unavailable', ['arguments', 'follow'], '연속 관측을 지원하는 호스트가 필요합니다.')
      const result = await runTask<Report>(
        task('session.watch', timeout(milliseconds(env.timeoutMs ?? 10000))),
        {
          mode: 'read',
          run: using<Subscription | undefined, Report>(
            () => (args.follow ? env.subscribeFile!(sessionFile(session)) : undefined),
            async (subscription, { signal }) => {
              do {
                signal.throwIfAborted()
                const { value } = await readSession({ ...bindEnvironment(env), signal }, session)
                signal.throwIfAborted()
                latest = value.latest
                earliest = value.history[0].sequence
                cursor ??= earliest - 1
                if (cursor < earliest - 1)
                  reject(
                    'cursor.expired',
                    ['arguments', 'after'],
                    '요청한 이벤트가 보존 범위를 벗어났습니다.',
                    { cursor, earliest, latest },
                  )
                if (cursor > latest)
                  reject('cursor.future', ['arguments', 'after'], '최신 이벤트보다 앞선 순번입니다.', {
                    cursor,
                    latest,
                  })
                for (const entry of value.history) {
                  if (entry.sequence <= cursor) continue
                  if (
                    matches(args.filter, entry.event) &&
                    (subject === 'event' || belongsToEntity(entry, command.resource.id))
                  ) {
                    const event = { session, ...entry }
                    if (env.onEvent) {
                      try {
                        await env.onEvent(streamedEvent.parse(event), signal)
                      } catch (error) {
                        throw new EngineFault(asIssue(error, 'effect', 'watch.consumer'))
                      }
                      signal.throwIfAborted()
                    }
                    events.push(event)
                  }
                  cursor = entry.sequence
                  if (events.length === limit) return ok(snapshot())
                }
                if (subscription) await subscription.next()
              } while (subscription)
              return ok(snapshot())
            },
            (subscription) => subscription?.close(),
          ),
        },
        { signal: env.signal },
      )
      if (!result.ok) throw new ObservedFailure(result.error, snapshot())
      return result.value
    },
  })
}
export const watchEvents = watch('event')
export const watchEntities = watch('entity')
