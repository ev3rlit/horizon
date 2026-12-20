import { z } from 'zod'
import {
  batch,
  cues,
  deliveryReportSchema,
  eventBatchSchema,
  message,
  replaySchema,
  seconds,
  type EventBatch,
} from './core.js'
import { passThrough, readFile } from './contracts.js'
import {
  comparisonInputs,
  located,
  readOperand,
  readSource,
  source,
  type SourceDocument,
} from './input.js'
import { batchContinuation, resumeBatch, simulateBatch } from './delivery.js'
import { orderedParts } from './ordered-parts.js'
import { mapSources } from './locations.js'
import { elapsed, play } from './program.js'
import { reject, inputFile, text, unwrap, type Environment } from './protocol.js'
import { recordingInput, recordingTarget } from './recordings.js'
import { operation, type Resource } from './registry.js'
import { sendBatch } from './sessions.js'

const target = { game: recordingInput.game.optional(), plugins: recordingInput.plugins, passThrough }
const options = z.strictObject(target)
type Binding = z.output<typeof options>
type Slice = { doc: SourceDocument; count: number; shape: 'batch' | 'list' | 'message' }
type Replay = z.output<typeof replaySchema>

/** Use the game's input binder even when no time was requested. The zero
 * here is only for linking an untimed batch, never a dispatch or queue. */
async function bind(
  env: Environment,
  args: Binding,
  value: EventBatch,
  parts: readonly Slice[],
  at = seconds(0),
  previous?: SourceDocument,
) {
  if (!args.game) {
    if (args.plugins)
      reject('input.conflict', ['arguments', 'plugins'], '플러그인 선택을 적용할 게임을 지정하세요.')
    return
  }
  const prefix: Replay = previous?.interpret(replaySchema.parse) ?? []
  const plan = await recordingTarget(env, args.game, args.plugins)
  const link = () => unwrap(plan.withInputs({ inputs: [...prefix, ...cues(at, value)] })).ir.inputs
  const main = previous ?? parts[0]?.doc
  if (!main) return link()
  // Locate the original row. A new --at value has no range in the batch.
  const diagnose = mapSources(main.diagnose, ([section, index, ...path]) => {
    if (section !== 'inputs' || typeof index !== 'number') return
    if (previous && index < prefix.length) return { diagnose: previous.diagnose, path: [index, ...path] }
    if (path[0] === 'at') return
    let local = index - prefix.length
    for (const part of parts) {
      if (local < part.count) {
        const prefix = part.shape === 'batch' ? ['items', local] : part.shape === 'list' ? [local] : []
        return { diagnose: part.doc.diagnose, path: [...prefix, ...path] }
      }
      local -= part.count
    }
  })
  return located(
    (error) =>
      error.path[0] === 'inputs' &&
      error.path[2] === 'at' &&
      typeof error.path[1] === 'number' &&
      error.path[1] >= prefix.length
        ? []
        : diagnose(error),
    link,
  )
}
const items = eventBatchSchema.shape.items
const item = items.element
const messages = orderedParts(item, items)
function piece(doc: SourceDocument) {
  const value = doc.interpret(eventBatchSchema.parse)
  return { value, doc, count: value.items.length, shape: 'batch' as const }
}
function fragment(doc: SourceDocument) {
  const raw = doc.value
  if (raw && typeof raw === 'object' && 'kind' in raw) return piece(doc)
  const parts = messages.read(doc)
  const shape: Slice['shape'] = Array.isArray(raw) ? 'list' : 'message'
  return { value: batch(parts), doc, count: parts.length, shape }
}

const eventMessage: Resource = {
  kind: 'message',
  aliases: ['messages'],
  summary: 'An untimed input event, addressed to one entity or broadcast',
  identifier: z
    .string()
    .regex(/^(0|[1-9][0-9]*)$/)
    .describe('Zero-based message index in the batch'),
  async identifiers({ env, file }) {
    if (!file) return []
    return piece(await readSource(env, { file })).value.items.map((_, i) => String(i))
  },
  operations: [
    operation({
      effect: 'read',
      permissions: ['read'],
      argumentPermissions: { game: ['filesystem'], plugins: ['filesystem'] },
      verb: 'create',
      summary: 'Build one event message and optionally check its game contract',
      args: options.extend(item.shape),
      result: item,
      async run({ env }, args) {
        const value = message(args.event, args.value, args.entity)
        await bind(env, args, batch(value), [])
        return value
      },
    }),
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check a single message without dispatching or adding a default value',
      args: options.extend(source),
      result: z.union([
        item,
        z.strictObject({ valid: z.literal(true), linked: z.boolean(), event: item.shape.event }),
      ]),
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const doc = await readSource(files, args)
        const value = doc.interpret(item.parse)
        await bind(files, args, batch(value), [{ doc, count: 1, shape: 'message' }])
        return args.passThrough ? value : { valid: true, linked: !!args.game, event: value.event }
      },
    }),
    operation({
      ...readFile,
      verb: 'export',
      id: 'required',
      summary: 'Extract one message from a batch in declaration order',
      args: z.strictObject({ ...source, passThrough }),
      result: item,
      async run({ env, command }, args) {
        const id = command.resource.id!
        const value = piece(await readSource(env, args)).value.items[Number(id)]
        if (!value)
          reject('message.missing', ['resource', 'id'], '묶음의 메시지 번호를 확인하세요.', { id })
        return value
      },
    }),
  ],
}
const eventGroup: Resource = {
  kind: 'batch',
  aliases: ['batches'],
  summary: 'An ordered group of untimed event messages',
  schemas: {
    batch: eventBatchSchema,
    'batch-fragment': z.union([eventBatchSchema, messages.schema]),
    'batch-continuation': batchContinuation,
  },
  operations: [
    simulateBatch,
    resumeBatch,
    sendBatch,
    operation({
      effect: 'read',
      permissions: ['read'],
      argumentPermissions: {
        game: ['filesystem'],
        plugins: ['filesystem'],
        file: ['filesystem'],
        stdin: ['filesystem'],
      },
      verb: 'create',
      summary: 'Group an inline event, message, list or batch and optionally check the game contract',
      args: options.extend({
        ...source,
        event: item.shape.event.optional(),
        entity: item.shape.entity,
        value: item.shape.value.meta({ examples: [1] }),
      }),
      conditions: [
        {
          when: 'event',
          then: { exclude: ['file', 'stdin', 'inputFormat'] },
          otherwise: { oneOf: ['file', 'stdin'], exclude: ['value', 'entity'] },
        },
      ],
      result: eventBatchSchema,
      async run({ env }, args) {
        if (args.event !== undefined) {
          const value = batch(message(args.event, args.value, args.entity))
          await bind(env, args, value, [])
          return value
        }
        const files = comparisonInputs(env)
        const part = fragment(await readSource(files, args))
        await bind(files, args, part.value, [part])
        return part.value
      },
    }),
    operation({
      ...readFile,
      verb: 'compose',
      summary: 'Concatenate messages, lists or batches in declaration order',
      args: options.extend({
        ...source,
        with: inputFile('Second message, list or batch (- for stdin)'),
      }),
      result: eventBatchSchema,
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const left = fragment(await readSource(files, args))
        const right = fragment(await readOperand(files, args.with, 'with'))
        const value = batch(left.value, right.value)
        await bind(files, args, value, [left, right])
        return value
      },
    }),
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check a batch and optionally bind every message without dispatching it',
      args: options.extend(source),
      result: z.union([
        eventBatchSchema,
        z.strictObject({ valid: z.literal(true), linked: z.boolean(), items: z.int() }),
      ]),
      async run({ env }, args) {
        const part = piece(await readSource(env, args))
        await bind(env, args, part.value, [part])
        return args.passThrough ? part.value : { valid: true, linked: !!args.game, items: part.count }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Schedule all messages at one instant, optionally after a previous replay',
      args: z.strictObject({
        ...recordingInput,
        at: text.describe('Elapsed seconds or a duration'),
        replay: play.replay,
        passThrough,
      }),
      result: replaySchema,
      async run({ env }, args) {
        const at = elapsed(args.at)
        const part = piece(await readSource(env, args))
        const previous = args.replay ? await readOperand(env, args.replay, 'replay') : undefined
        return bind(env, args, part.value, [part], at, previous)
      },
    }),
  ],
}
const delivery: Resource = {
  kind: 'delivery',
  aliases: ['deliveries'],
  summary: 'An engine delivery report, including refused messages and cancellation',
  schemas: { delivery: deliveryReportSchema },
  operations: [
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Read a saved delivery report without resending any message',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([
        deliveryReportSchema,
        z.strictObject({
          valid: z.literal(true),
          items: z.int(),
          remaining: z.int(),
          errors: z.int(),
          cancelled: z.boolean(),
        }),
      ]),
      async run({ env }, args) {
        const report = (await readSource(env, args)).interpret(deliveryReportSchema.parse)
        if (args.passThrough) return report
        return {
          valid: true,
          items: report.items.length,
          errors: report.items.filter((row) => row.error).length,
          remaining: report.remaining,
          cancelled: !!report.cancelled,
        }
      },
    }),
  ],
}
export const batchResources = [eventGroup, eventMessage, delivery]
