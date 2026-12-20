import { z } from 'zod'
import {
  commandInputSchema,
  eventBatchSchema,
  eventValueSchema,
  fieldSchema,
  replaySchema,
  type EventField,
  type GamePlan,
} from './core.js'
import { targeted } from './core-rules.js'
import { assertSessionSource } from './checkpoints.js'
import { passThrough, readFile } from './contracts.js'
import { inspectPlan } from './plan-source.js'
import { author, entityId, type Playback } from './program.js'
import { reject } from './protocol.js'
import { jsonSchema, operation, type Call, type IdentifierQuery } from './registry.js'

const options = { ...author, entity: replaySchema.element.shape.entity }
const input = z.strictObject({
  id: replaySchema.element.shape.event,
  ...targeted?.shape,
  fields: z.array(fieldSchema).optional(),
  handlers: z.array(
    z.strictObject({
      rule: z.string(),
      entity: entityId,
      label: z.string().optional(),
      path: z.array(z.union([z.string(), z.int().nonnegative()])),
    }),
  ),
})
const schema = z.record(z.string(), z.json())

/** The graph contains one handler per matched entity, even for a system.
 * The plan has already checked that all receivers agree on the contract. */
function routes(plan: GamePlan, entity?: string) {
  if (entity && !plan.ir.entities.some((item) => item.id === entity))
    reject('entity.missing', ['arguments', 'entity'], '게임에 이 엔티티가 없습니다.', { id: entity })
  const events = new Map<string, z.output<typeof input>>()
  for (const { id: rule, entity: target, path, trigger } of plan.graph.rules) {
    if (trigger.kind !== 'event' || (entity && target !== entity)) continue
    const { name: id, label } = trigger
    let entry = events.get(id)
    if (!entry) {
      const fields = plan.fieldsFor(id)
      entry = {
        id,
        ...(plan.requiresTarget?.(id) && { target: 'required' as const }),
        ...(fields && { fields: [...fields] }),
        handlers: [],
      }
      events.set(id, entry)
    }
    entry.handlers.push({ rule, entity: target, path, ...(label !== undefined && { label }) })
  }
  return events
}

function range(input: EventField['input']) {
  return (input.kind === 'integer' ? z.int() : z.number()).min(input.min).max(input.max)
}

export function actionValueSchema(input?: z.output<typeof commandInputSchema>) {
  if (!input) return jsonSchema(z.never())
  return jsonSchema(input.kind === 'record' ? valueType(input.fields) : range(input))
}

// Project the actual game-specific contract for callers creating inputs.
// Acceptance still belongs to the engine, including live dispatch.
function valueType(fields?: readonly EventField[]) {
  if (!fields) return eventValueSchema.options[0]
  return z.strictObject(Object.fromEntries(fields.map(({ id, input }) => [id, range(input)])))
}

const message = eventBatchSchema.shape.items.element
function messageSchema(event: z.output<typeof input>, selected?: string) {
  const recipients = z.enum([...new Set(event.handlers.map((handler) => handler.entity))])
  const value = valueType(event.fields)
  // A caller requesting one entity must not generate an accidental broadcast.
  return jsonSchema(
    message.extend({
      event: z.literal(event.id),
      entity: selected || event.target === 'required' ? recipients : recipients.optional(),
      value: event.fields ? value : value.optional(),
    }),
  )
}

async function list({ command, env }: Call, args: Playback & { entity?: string }) {
  assertSessionSource(command)
  const { plan } = await inspectPlan(env, args, command.context.session)
  return routes(plan, args.entity)
}
export async function eventIdentifiers({ env, file, data, plugins, session }: IdentifierQuery) {
  if (!session && !file) return []
  const { plan } = await inspectPlan(env, { file, data, plugins }, session)
  return [...routes(plan).keys()]
}
export const eventSchemas = {
  'event-field': fieldSchema,
  'event-value': eventValueSchema,
  'event-message': message,
}
export const eventDiscovery = [
  operation({
    ...readFile,
    verb: 'get',
    session: 'optional',
    summary: 'List accepted input events and matched handlers without dispatching',
    args: z.strictObject(options),
    result: z.array(input),
    async run(call, args) {
      return [...(await list(call, args)).values()]
    },
  }),
  operation({
    ...readFile,
    verb: 'describe',
    session: 'optional',
    id: 'required',
    summary: 'Inspect recipients or export a value or message schema',
    args: z.strictObject({
      ...options,
      emit: z
        .enum(['schema', 'message-schema'])
        .describe('JSON Schema for just the value or for one untimed batch item')
        .optional(),
      passThrough,
    }),
    result: z.union([input.extend({ valueRequired: z.boolean(), valueSchema: schema }), schema]),
    async run(call, args) {
      const id = call.command.resource.id!
      const event = (await list(call, args)).get(id)
      if (!event) reject('event.missing', ['resource', 'id'], '이 입력을 받는 규칙이 없습니다.', { id })
      if (args.emit === 'message-schema') return messageSchema(event, args.entity)
      const value = jsonSchema(valueType(event.fields))
      return args.emit === 'schema'
        ? value
        : { ...event, valueRequired: !!event.fields, valueSchema: value }
    },
  }),
]
