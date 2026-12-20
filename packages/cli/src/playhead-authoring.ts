import { z } from 'zod'
import {
  compilePlayheadResult,
  controlSchema,
  markerSchema,
  playheadResult,
  playheadSchema,
  playWhen,
  pauseWhen,
  resumeWhen,
  stopWhen,
  seekWhen,
} from './core-animation.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, located, readSource, readOperand, source, type Source } from './input.js'
import { orderedOrigins, orderedParts } from './ordered-parts.js'
import { inputFile, reject, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

const input = z.strictObject({ ...source, passThrough })
const parts = orderedParts(controlSchema)
export const markerParts = orderedParts(markerSchema, playheadSchema.shape.markers.unwrap())
const [simple, seek] = controlSchema.options
const { trigger } = simple.shape
const mode = z.enum([...simple.shape.kind.options, seek.shape.kind.value])
const actions = { play: playWhen, pause: pauseWhen, resume: resumeWhen, stop: stopWhen }

export async function prepareHead(env: Environment, args: Source) {
  return (await readSource(env, args)).interpret((value) => unwrap(compilePlayheadResult(value)))
}

export const controls: Resource = {
  kind: 'control',
  aliases: ['controls'],
  identifier: z
    .string()
    .regex(/^(0|[1-9][0-9]*)$/)
    .describe('Zero-based playhead control index'),
  summary: 'A trigger and the playback action it requests',
  schemas: { control: controlSchema, controls: parts.schema },
  async identifiers({ env, file }) {
    if (!file) return []
    return (await prepareHead(env, { file })).ir.controls.map((_, i) => String(i))
  },
  operations: [
    operation({
      ...readFile,
      verb: 'get',
      summary: 'Read all controls in declaration order',
      args: input,
      result: playheadSchema.shape.controls,
      run: async ({ env }, args) => (await prepareHead(env, args)).ir.controls,
    }),
    operation({
      ...readFile,
      verb: 'create',
      positional: ['mode'],
      summary: 'Pair a trigger with play, pause, resume, stop or a seek expression',
      args: input.extend({
        mode,
        expression: inputFile('Seek destination expression in seconds (- for stdin)').optional(),
      }),
      conditions: [
        {
          when: 'mode',
          is: 'seek',
          then: { require: ['expression'] },
          otherwise: { exclude: ['expression'] },
        },
      ],
      result: controlSchema,
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const when = (await readSource(files, args)).interpret(trigger.parse)
        if (args.mode !== 'seek') return actions[args.mode](when)
        const doc = await readOperand(files, args.expression!, 'expression')
        return seekWhen(when, doc.interpret(seek.shape.seconds.parse))
      },
    }),
    operation({
      ...readFile,
      verb: 'export',
      id: 'required',
      summary: 'Extract a control, its trigger, or the seconds expression of a seek',
      args: input.extend({ emit: z.enum(['control', 'trigger', 'seconds']).optional() }),
      result: z.union([controlSchema, trigger, seek.shape.seconds]),
      async run({ env, command }, args) {
        const id = command.resource.id!
        const control = (await prepareHead(env, args)).ir.controls[Number(id)]
        if (!control)
          reject('control.missing', ['resource', 'id'], '재생 제어 번호를 확인하세요.', { id })
        if (args.emit === 'trigger') return control.trigger
        if (args.emit !== 'seconds') return control
        if (control.kind !== 'seek')
          reject('control.seconds', ['arguments', 'emit'], 'seek 제어만 탐색 위치를 가집니다.', {
            id,
            kind: control.kind,
          })
        return control.seconds
      },
    }),
  ],
}

const additions = input.extend({
  with: inputFile('One control or an ordered list to append (- for stdin)').optional(),
  markers: inputFile('One marker or an ordered list to append (- for stdin)').optional(),
})
async function assemble(env: Environment, args: z.infer<typeof additions>, id?: string) {
  const files = comparisonInputs(env)
  const base = await readSource(files, args)
  const starting = id === undefined ? base.interpret(playheadSchema.parse) : id
  const prefix = typeof starting === 'string' ? parts.read(base) : []
  const n = typeof starting === 'string' ? prefix.length : starting.controls.length
  const extra = args.with ? await readOperand(files, args.with, 'with') : undefined
  const next = extra ? parts.read(extra) : []
  const supplied = args.markers ? await readOperand(files, args.markers, 'markers') : undefined
  const marks = supplied ? markerParts.read(supplied) : []
  const prior = typeof starting === 'string' ? 0 : (starting.markers?.length ?? 0)
  const controls = orderedOrigins('controls', base, n, id !== undefined, extra)
  const diagnose = supplied
    ? orderedOrigins('markers', base, prior, false, supplied, controls)
    : controls
  return located(diagnose, () => {
    const result = playheadResult(starting, prefix, next, marks)
    return unwrap(compilePlayheadResult(unwrap(result))).ir
  })
}

export const playheadRecipes = [
  operation({
    ...readFile,
    verb: 'create',
    id: 'required',
    summary: 'Declare a local animation clock from controls and optional markers',
    args: additions,
    result: playheadSchema,
    run: ({ env, command }, args) => assemble(env, args, command.resource.id!),
  }),
  operation({
    ...readFile,
    verb: 'compose',
    summary: 'Append controls or markers and recheck the complete local clock',
    args: additions,
    conditions: [{ when: 'with', otherwise: { require: ['markers'] } }],
    result: playheadSchema,
    run: ({ env }, args) => assemble(env, args),
  }),
]
