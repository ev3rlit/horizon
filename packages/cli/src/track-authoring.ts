import { z } from 'zod'
import { measureResult } from './core.js'
import {
  compileTrackResult,
  hold,
  linear,
  smoothStep,
  track as newTrack,
  trackSchema,
} from './core-animation.js'
import { passThrough, readFile } from './contracts.js'
import {
  comparisonInputs,
  located,
  readOperand,
  readSource,
  source,
  type SourceDocument,
} from './input.js'
import { mapSources } from './locations.js'
import { elapsed } from './program.js'
import { inputFile, reject, text, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

const { keys, unit, mode } = trackSchema.shape
const key = keys.element
const list = z.array(key).nonempty()
const easing = { linear, hold, smoothStep }
const input = z.strictObject({ ...source, passThrough })

export const keyframes: Resource = {
  kind: 'keyframe',
  aliases: ['keyframes'],
  identifier: z
    .string()
    .regex(/^(0|[1-9][0-9]*)$/)
    .describe('Zero-based key index'),
  summary: 'A timed measure with an easing curve for the following interval',
  schemas: { keyframe: key, 'track-keys': z.union([key, list]) },
  operations: [
    operation({
      ...readFile,
      verb: 'create',
      summary: 'Declare a key, preserving the original value expression',
      args: input.extend({
        at: text.describe('Elapsed seconds or duration'),
        ease: key.shape.ease.shape.kind.optional(),
      }),
      result: key,
      async run({ env }, args) {
        const at = elapsed(args.at)
        const doc = await readSource(env, args)
        doc.interpret((value) => unwrap(measureResult(value)))
        return key.parse({
          kind: 'keyframe',
          at,
          value: doc.value,
          ease: easing[args.ease ?? 'linear'](),
        })
      },
    }),
    operation({
      ...readFile,
      verb: 'export',
      id: 'required',
      summary: 'Read one key by its zero-based index in a checked track',
      args: input,
      result: key,
      async run({ env, command }, args) {
        const doc = await readSource(env, args)
        const plan = doc.interpret((value) => unwrap(compileTrackResult(value)))
        const id = command.resource.id!
        const selected = plan.ir.keys[Number(id)]
        if (!selected)
          reject('keyframe.missing', ['resource', 'id'], '키프레임 번호를 확인하세요.', {
            id,
            count: plan.ir.keys.length,
          })
        return selected
      },
    }),
  ],
}

const additions = input.extend({
  with: inputFile('Keyframe or ordered keyframe list to append (- for stdin)').optional(),
  mode: mode.optional(),
})
const create = additions.extend({ unit })
type Options = z.output<typeof additions> | z.output<typeof create>
function readKeys(doc: SourceDocument) {
  return doc.interpret((value) => (Array.isArray(value) ? list.parse(value) : [key.parse(value)]))
}

async function assemble(env: Environment, args: Options) {
  const files = comparisonInputs(env)
  const base = await readSource(files, args)
  const first =
    'unit' in args ? { ...newTrack(args.unit), keys: readKeys(base) } : base.interpret(trackSchema.parse)
  const extra = args.with ? await readOperand(files, args.with, 'with') : undefined
  const more = extra ? readKeys(extra) : []
  const count = first.keys.length
  // Key expressions from files are unbranded until linked. Keep their
  // original tree and let the compiler check every unit and interval once.
  const diagnose = mapSources(base.diagnose, ([name, index, ...rest]) => {
    if (name !== 'keys') return
    if (typeof index !== 'number')
      return { diagnose: (extra ?? base).diagnose, path: [], ancestor: true }
    const appended = index >= count
    if (!appended && !('unit' in args)) return
    const doc = appended ? extra : base
    if (!doc) return
    return {
      diagnose: doc.diagnose,
      path: Array.isArray(doc.value) ? [appended ? index - count : index, ...rest] : rest,
    }
  })
  const doc = { ...first, mode: args.mode ?? first.mode, keys: [...first.keys, ...more] }
  return located(diagnose, () => unwrap(compileTrackResult(doc)).ir)
}

export const trackRecipes = [
  operation({
    ...readFile,
    verb: 'create',
    summary: 'Assemble at least two keys into a track and check units and times',
    args: create,
    result: trackSchema,
    run: ({ env }, args) => assemble(env, args),
  }),
  operation({
    ...readFile,
    verb: 'compose',
    summary: 'Append keys, change the playback mode, or do both',
    args: additions,
    conditions: [{ when: 'with', otherwise: { require: ['mode'] } }],
    result: trackSchema,
    run: ({ env }, args) => assemble(env, args),
  }),
]
