import { z } from 'zod'
import { acceptsArgument, fieldSchema, gameSchema } from './core.js'
import {
  at,
  every,
  event,
  targeted,
  field,
  integerInput,
  numberInput,
  deadline,
  deadlineModes,
  change,
  changeModes,
} from './core-rules.js'
import { componentLocation } from './component-authoring.js'
import { samplingFrequency, timing } from './cadence.js'
import { passThrough, readFile } from './contracts.js'
import {
  comparisonInputs,
  located,
  readOperand,
  readSource,
  source,
  type SourceDocument,
} from './input.js'
import { orderedOrigins, orderedParts } from './ordered-parts.js'
import { elapsed } from './program.js'
import { inputFile, parse, reject, text } from './protocol.js'
import { operation, type Resource } from './registry.js'

const trigger = gameSchema.shape.entities.element.shape.rules.element.shape.trigger
const kinds = trigger.options[0].options
type TimerOrEvent = (typeof kinds)[number]
// Additional engine variants may appear between known members. Only
// advertise forms for which this adapter has a corresponding builder.
function variant<K extends z.output<TimerOrEvent>['kind']>(name: K) {
  const branch = kinds.find(
    (item): item is Extract<TimerOrEvent, { shape: { kind: z.ZodLiteral<K> } }> =>
      item.shape.kind.value === name,
  )
  if (!branch) throw new Error('Missing engine trigger schema for ' + name)
  return branch
}
const named = variant('event'),
  once = variant('at'),
  repeated = variant('every'),
  rate = variant('frequency')
const modes = z.enum([
  named.shape.kind.value,
  once.shape.kind.value,
  repeated.shape.kind.value,
  rate.shape.kind.value,
  ...deadlineModes,
  ...changeModes,
])
const fields = orderedParts(fieldSchema)
const [whole, real] = fieldSchema.shape.input.options
// Preserve each engine bound type in both the JSON request schema and
// preflight. The flat shape still exposes one set of named CLI options.
const integerArgs = whole.omit({ kind: true }).extend({ type: whole.shape.kind, passThrough })
const numberArgs = real.omit({ kind: true }).extend({ type: real.shape.kind, passThrough })
const typed = z.discriminatedUnion('type', [integerArgs, numberArgs])
const limits = numberArgs
  .extend({ type: z.enum([whole.shape.kind.value, real.shape.kind.value]) })
  .superRefine((args, ctx) => {
    const result = typed.safeParse(args)
    if (!result.success) for (const issue of result.error.issues) ctx.addIssue({ ...issue })
  })
  .meta({ oneOf: z.toJSONSchema(typed, { io: 'input' }).oneOf })
const elements = inputFile('Event field or nonempty list of fields (- for stdin)')

const fieldResource: Resource = {
  kind: 'event-field',
  aliases: ['event-fields'],
  identifier: fieldSchema.shape.id,
  summary: 'A named number or integer in a structured event',
  schemas: { 'event-fields': fields.schema },
  operations: [
    operation({
      verb: 'create',
      id: 'required',
      effect: 'read',
      permissions: ['read'],
      summary: 'Declare one public event field with inclusive bounds',
      args: limits,
      result: fieldSchema,
      run({ command }, args) {
        const build = args.type === 'integer' ? integerInput : numberInput
        const input = build(args.min, args.max)
        if (!acceptsArgument(input, input.min))
          reject('input.range', ['arguments', 'max'], '입력 필드의 최댓값은 최솟값 이상이어야 합니다.')
        return field(command.resource.id!, input)
      },
    }),
  ],
}

function eventTrigger(current: z.output<typeof named>, extra: SourceDocument, base?: SourceDocument) {
  const next = fields.read(extra)
  const previous = current.fields ?? []
  const diagnose = base
    ? orderedOrigins('fields', base, previous.length, false, extra)
    : orderedOrigins('fields', extra, next.length, true)
  return located(diagnose, () =>
    named.parse({ ...current, ...event(current.name, current.label, previous, next) }),
  )
}

const timerArguments = z.strictObject({
  mode: modes,
  value: text.describe('Event name, elapsed time, interval or component to observe').optional(),
  ...(deadline || change
    ? { via: named.shape.name.describe('Relation to the observed component').optional() }
    : {}),
  ...(change
    ? { direction: change.directions.describe('Effective change to observe (default any)').optional() }
    : {}),
  count: timing.shape.frequency.optional(),
  window: timing.shape.window,
  label: named.shape.label,
  fields: elements.optional(),
  ...targeted?.shape,
  passThrough,
})
const triggerResource: Resource = {
  kind: 'trigger',
  aliases: ['triggers'],
  schemas: { trigger },
  summary: 'A game event, timer, change or condition for a rule or playback control',
  operations: [
    operation({
      verb: 'create',
      effect: 'read',
      permissions: ['read'],
      argumentPermissions: { fields: ['filesystem'] },
      summary: 'Declare an event, timer or component change',
      positional: ['mode', 'value'],
      args: timerArguments,
      conditions: [
        {
          when: 'mode',
          is: 'frequency',
          then: { require: ['count'], exclude: ['value'] },
          otherwise: { require: ['value'], exclude: ['count', 'window'] },
        },
        {
          when: 'mode',
          is: 'event',
          otherwise: { exclude: ['label', 'fields', ...Object.keys(targeted?.shape ?? {})] },
        },
        ...modes.options
          .filter((mode) => (deadline || change) && mode !== 'deadline' && mode !== 'changed')
          .map((is) => ({ when: 'mode', is, then: { exclude: ['via'] } })),
        ...changeModes.map((is) => ({ when: 'mode', is, otherwise: { exclude: ['direction'] } })),
      ],
      result: trigger,
      async run({ env }, args) {
        if (args.mode === 'frequency') return samplingFrequency(args.count!, args.window)
        const path = ['arguments', 'value']
        if (args.mode === 'event') {
          const name = parse(named.shape.name, args.value, path)
          const base = event(name, args.label)
          const current = targeted && args.target ? targeted.build(base) : base
          if (!args.fields) return current
          return eventTrigger(current, await readOperand(env, args.fields, 'fields'))
        }
        const via = typeof args.via === 'string' ? args.via : undefined
        if (args.mode === 'deadline' && deadline)
          return deadline(componentLocation(args.value!, via, path))
        if (args.mode === 'changed' && change) {
          const build = change.builders[change.directions.parse(args.direction ?? 'any')]
          return build(componentLocation(args.value!, via, path))
        }
        const duration = elapsed(args.value!, undefined, path)
        return args.mode === 'at'
          ? at(parse(once.shape.time, duration, path))
          : every(parse(repeated.shape.period, duration, path))
      },
    }),
    operation({
      ...readFile,
      verb: 'compose',
      summary: targeted
        ? 'Require a recipient or append fields to a named event'
        : 'Append fields to a named event in declaration order',
      args: z.strictObject({
        ...source,
        with: targeted ? elements.optional() : elements,
        ...targeted?.shape,
        passThrough,
      }),
      conditions: targeted ? [{ when: 'with', otherwise: { require: ['target'] } }] : undefined,
      result: named,
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const base = await readSource(files, args)
        const original = base.interpret(named.parse)
        const current = targeted && args.target ? targeted.build(original) : original
        return args.with
          ? eventTrigger(current, await readOperand(files, args.with, 'with'), base)
          : current
      },
    }),
  ],
}
export const triggerResources = [fieldResource, triggerResource]
