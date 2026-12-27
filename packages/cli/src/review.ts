import { z } from 'zod'
import {
  declarationSource,
  fieldSummarySchema,
  surfaceSummarySchema,
  languageTools,
  measureResult,
  controllerReviewSchema,
  type MoveQuery,
  audioGraphReviewSchema,
  musicReviewSchema,
  vfxReviewSchema,
  partSummarySchema,
  modelSummarySchema,
  sourceSpanSchema,
  pluginLockSchema,
  quantitySchema,
  reviewer,
  type ConstraintInspection,
  type Definition,
  type ReviewFailure,
  type StreamSummary,
  type Suggestion,
} from './core.js'
import { playheadSchema } from './core-animation.js'
import { passThrough, readFile } from './contracts.js'
import {
  rigSummary,
  skeletonSummary,
  jointPose,
  jointId,
  constraintResult,
  contactSample,
} from './joint-contracts.js'
import {
  comparisonInputs,
  readOperand,
  readOperandText,
  readDeclarationText,
  documentSource,
} from './input.js'
import { installed } from './packages.js'
import { selection, sourcePath, sourceSelections } from './source-path.js'
import { presentationSeconds } from './presentation-time.js'
import { displayLocations, locationSchema, locationSummary } from './locations.js'
import { author, elapsed, eventFields, gameInput, scenarioSources, type Playback } from './program.js'
import {
  checkCancelled,
  inputFile,
  reject,
  LocatedFailure,
  text,
  unwrap,
  type Environment,
} from './protocol.js'
import { operation, type Resource } from './registry.js'
import { roomSummary } from './room-storage.js'
import { linkSchemas } from './schema-sets.js'
import { saveInfo } from './saves.js'
import {
  blendPreview,
  blendSummary,
  clipSummary,
  pose,
  trackSummary,
  trackPreview,
} from './track-contracts.js'

const definition = z.strictObject({
  path: locationSchema.shape.path,
  start: z.int().nonnegative(),
  end: z.int().nonnegative(),
}) satisfies z.ZodType<Definition>
const suggestion = z.strictObject({
  label: z.string(),
  kind: z.enum(['property', 'feature', 'value']),
  start: z.int().nonnegative(),
  end: z.int().nonnegative(),
  text: z.string(),
  required: z.boolean().optional(),
  detail: z.string().optional(),
  description: z.string().optional(),
}) satisfies z.ZodType<Suggestion>
const streaming = z.strictObject({
  chunks: z.int().nonnegative(),
  inline: z.int().nonnegative(),
  bodies: z.int().nonnegative(),
  deferred: z.array(z.strictObject({ chunk: text, asset: text })),
}) satisfies z.ZodType<StreamSummary>
const sourceSpan = sourceSpanSchema
const inspection = z.strictObject({
  tip: jointId,
  target: jointId,
  result: constraintResult,
  contact: contactSample.extend({ source: sourceSpan }).optional(),
  after: z.array(constraintResult.shape.index),
  source: sourceSpan,
}) satisfies z.ZodType<ConstraintInspection>
const linked = z.strictObject({
  kind: z.enum([
    'world',
    'game',
    'scenario',
    'domain',
    'features',
    'network',
    'snapshot',
    'save',
    'room',
    'streaming',
    'trials',
    'measure',
    'scalarField',
    'surface',
    'vfx',
    'vfxSequence',
    'controller',
    'audioGraph',
    'music',
    'soundtrack',
    'track',
    'clip',
    'blendTree',
    'skeleton',
    'rig',
    'playhead',
    'signals',
    'meter',
    'verticalBody',
    'model3d',
    'modeling.source',
  ]),
  model: modelSummarySchema.optional(),
  entities: z.int().nonnegative(),
  rules: z.int().nonnegative(),
  save: saveInfo.optional(),
  room: roomSummary.optional(),
  streaming: streaming.optional(),
  trials: z.strictObject({ runs: z.int().positive(), signals: z.int().positive() }).optional(),
  measure: quantitySchema.optional(),
  field: fieldSummarySchema.optional(),
  surface: surfaceSummarySchema.optional(),
  controller: controllerReviewSchema.optional(),
  audioGraph: audioGraphReviewSchema.optional(),
  music: musicReviewSchema.optional(),
  vfx: vfxReviewSchema.optional(),
  track: trackSummary.extend({ preview: trackPreview.optional() }).optional(),
  clip: clipSummary.extend({ pose: pose.optional() }).optional(),
  blendTree: blendSummary.extend({ preview: blendPreview.optional() }).optional(),
  skeleton: skeletonSummary.optional(),
  rig: rigSummary.optional(),
  posture: z
    .strictObject({
      pose: jointPose,
      sources: z.array(sourceSpan).nonempty(),
      constraints: z.array(inspection).nonempty().optional(),
      driver: quantitySchema.optional(),
    })
    .optional(),
  playhead: z
    .strictObject({
      id: playheadSchema.shape.id,
      controls: z.int().positive(),
      markers: z.int().positive().optional(),
      state: z
        .strictObject({
          position: z.int().nonnegative(),
          playing: z.boolean(),
          nextMarker: z
            .strictObject({
              index: z.int().nonnegative(),
              position: z.int().positive(),
              tick: z.int().nonnegative(),
            })
            .optional(),
          recent: eventFields.outputs.max(8).optional(),
        })
        .optional(),
    })
    .optional(),
  part: partSummarySchema.optional(),
  signals: z
    .strictObject({
      bindings: z.int().positive(),
      clocks: z.int().positive(),
      values: z.array(quantitySchema.omit({ kind: true }).extend({ target: text })).optional(),
    })
    .optional(),
  plugins: pluginLockSchema.optional(),
})
function result<T extends { ok: true }>(value: T | ReviewFailure) {
  if (!value.ok) throw new LocatedFailure(value.error, value.locations)
  const { ok: _, ...report } = value
  return report
}

const editing = {
  ...author,
  schemas: inputFile('Project schema set for this editor request (- for stdin)').optional(),
}
async function language(env: Environment, args: Playback & { schemas?: string }, editing = true) {
  const files = comparisonInputs(env)
  const input = await readDeclarationText(files, args, { editing })
  const schemas = args.schemas
    ? linkSchemas(await readOperand(files, args.schemas, 'schemas'))
    : undefined
  const tools = languageTools({
    ...(await scenarioSources(files, args)),
    registry: installed(files),
    schemas,
  })
  checkCancelled(env.signal)
  return { input, tools }
}

// The reviewer knows the document kind. It permits a final fade or burst
// past the scheduling limit while retaining the game's duration rules.
function previewTime(at: string) {
  const time = presentationSeconds(at)
  return time > 86400 ? time : elapsed(at)
}

async function review(env: Environment, args: Playback) {
  const input = await readDeclarationText(env, args)
  const plugins = args.plugins ? await readOperandText(env, args.plugins, 'plugins') : undefined
  // The reviewer links the original two texts so each diagnostic retains
  // the correct document. Never share a linked library across invocations.
  const tools = reviewer({
    ...(await scenarioSources(env, { data: args.data })),
    registry: installed(env),
  })
  checkCancelled(env.signal)
  return { tools, input: { ...input, plugins } }
}

/** Supply unparsed text, preserving BOMs, duplicate keys, CRLF, and the exact
 * source that Studio's reviewer will select. Dispatch belongs to the core. */
export const sourceReview: Resource = {
  kind: 'source',
  aliases: ['declaration'],
  summary:
    'Review model, modeling source, game, composition, scenario, world, domain, network, snapshot, save, room, streaming, trials, measures, signals, fields, surfaces, visual effects, bursts, audio graphs, music, soundtracks, tracks, clips, blend trees, skeletons, rigs, meters or vertical motion',
  operations: [
    ...sourceSelections,
    operation({
      ...readFile,
      verb: 'complete',
      summary: 'Suggest edits for JSON or YAML at a UTF-16 offset, defaulting to the end',
      args: z.strictObject({
        ...editing,
        offset: z
          .int()
          .nonnegative()
          .describe('Zero-based UTF-16 offset in the original text')
          .optional(),
      }),
      result: z.array(suggestion),
      async run({ env }, args) {
        const { input, tools } = await language(env, args)
        return unwrap(tools.complete(input, args.offset ?? input.text.length))
      },
    }),
    operation({
      ...readFile,
      verb: 'resolve',
      summary: 'Find declarations referenced at a UTF-16 offset or an exact source path',
      args: z.strictObject({
        ...gameInput,
        passThrough,
        offset: z.int().describe('Zero-based UTF-16 offset of a reference').optional(),
        path: sourcePath.optional(),
      }),
      conditions: [{ when: 'path', then: { exclude: ['offset'] }, otherwise: { require: ['offset'] } }],
      result: z.array(definition),
      async run({ env }, args) {
        const { input, tools } = await language(env, args, false)
        const target = args.path ? selection(input, args.path) : undefined
        if (target && typeof target.value !== 'string') return []
        const found = tools.definitions(input, target?.span.start.offset ?? args.offset!)
        // Only parse again on failure to attach the original syntax range.
        // Completion may repair partial tokens, but resolution never does.
        if (!found.ok && found.error.code !== 'language.offset')
          documentSource(input.text, input.name, input.format)
        return unwrap(found)
      },
    }),
    operation({
      ...readFile,
      verb: 'diagnose',
      summary: 'Return editor diagnostics for an in-progress declaration without running it',
      args: z.strictObject(editing),
      result: z.strictObject({
        valid: z.boolean(),
        diagnostics: z.array(locationSchema),
        locationSummary: locationSummary.optional(),
      }),
      async run({ env }, args) {
        const { input, tools } = await language(env, args)
        const { entries: diagnostics, ...summary } = displayLocations(tools.diagnostics(input))
        return { valid: diagnostics.length === 0, diagnostics, ...summary }
      },
    }),
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Detect and link a declaration without dispatching scheduled actions',
      args: z.strictObject({ ...author, passThrough }),
      result: z.union([linked.extend({ valid: z.literal(true) }), z.record(z.string(), z.json())]),
      async run({ env }, args) {
        const { tools, input } = await review(env, args)
        const report = result(tools.validate(input))
        return args.passThrough
          ? unwrap(declarationSource(input.text, input.format, input.name).read())
          : { valid: true, ...report }
      },
    }),
    operation({
      verb: 'preview',
      effect: 'preview',
      permissions: ['read', 'filesystem', 'execute', 'preview'],
      summary: 'Preview a declaration in isolation and count outputs and recovered errors',
      args: z.strictObject({
        ...author,
        at: text.describe('Through elapsed seconds or a duration').optional(),
        move: inputFile('Planar move with from and to points (- for stdin)').optional(),
        controls: inputFile('Audio graph control values in JSON or YAML (- for stdin)').optional(),
        measure: inputFile(
          'Driver quantity or expression for a blend-tree rig (- for stdin)',
        ).optional(),
      }),
      conditions: [
        { when: 'controls', then: { exclude: ['measure', 'move'] } },
        { when: 'move', then: { exclude: ['measure'] } },
      ],
      result: linked.extend({
        time: z.number(),
        outputs: z.int().nonnegative(),
        recovered: z.int().nonnegative(),
      }),
      async run({ env }, args) {
        const through = args.at === undefined ? undefined : previewTime(args.at)
        const files = comparisonInputs(env)
        const { tools, input } = await review(files, args)
        const doc = args.measure ? await readOperand(files, args.measure, 'measure') : undefined
        const driver = doc?.interpret((raw) => unwrap(measureResult(raw)))
        const move = args.move ? await readOperand(files, args.move, 'move') : undefined
        const controls = args.controls ? await readOperand(files, args.controls, 'controls') : undefined
        checkCancelled(env.signal)
        // As in Studio, request links from solved constraints to their original goals.
        const answer = tools.preview({
          ...input,
          through,
          traceConstraints: true,
          ...(driver && { driver }),
          ...(move && { move: move.value as MoveQuery }),
          // The compiled graph owns the vocabulary and checks every value.
          ...(controls && { controls: controls.value as Record<string, number> }),
        })
        if (
          move &&
          !answer.ok &&
          answer.error.path[0] === 'move' &&
          answer.error.code !== 'review.move'
        ) {
          const diagnose = move.diagnoseWith((path) => (path[0] === 'move' ? path.slice(1) : path))
          throw new LocatedFailure(answer.error, [...diagnose(answer.error), ...answer.locations])
        }
        if (
          controls &&
          !answer.ok &&
          answer.error.path[0] === 'controls' &&
          answer.error.code !== 'review.controls'
        ) {
          const diagnose = controls.diagnoseWith((path) =>
            path[0] === 'controls' ? path.slice(1) : path,
          )
          throw new LocatedFailure(answer.error, diagnose(answer.error))
        }
        if (doc && !answer.ok && answer.error.path[0] === 'driver') {
          const diagnose = doc.diagnoseWith((path) => (path[0] === 'driver' ? path.slice(1) : path))
          throw new LocatedFailure(answer.error, diagnose(answer.error))
        }
        const report = result(answer)
        if (driver && !report.posture?.driver)
          reject('review.driver', ['driver'], '이 미리보기는 구동값을 받지 않습니다.')
        return report
      },
    }),
  ],
}
