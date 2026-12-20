import type { z } from 'zod'
import { declarationSource, type Diagnostic } from '../authoring.js'
import { sourceText } from '../source-text.js'
import { checkTree } from '../declarations.js'
import {
  gameSchema,
  eventBatchSchema,
  deliveryReportSchema,
  failureReportSchema,
  replaySchema,
  recordingSchema,
  changeSchema,
  snapshotSchema,
  type GameLibrary,
} from '../composition/index.js'
import { asIssue, attempt, err, issue, ok, type SourcePath, type Result } from '../result.js'
import { reviewer, type DeclarationText } from '../review.js'
import { worldSchema } from '../world.js'
import { networkSchema } from '../network/schema.js'
import { roomSchema } from '../network/room-state.js'
import { domainSchema } from '../domains/schema.js'
import { meterSchema } from '../domains/audio.js'
import { motionSchema } from '../domains/motion.js'
import { scenarioSchema } from '../scenario.js'
import { saveSchema, persistenceSchema } from '../persistence/schema.js'
import { intentSchema, editSchema } from '../intent/schema.js'
import { behaviorSchema } from '../ai/schema.js'
import { pluginSchema, pluginLockSchema } from '../plugins/schema.js'
import type { registry as createRegistry } from '../plugins/index.js'
import { uiSchema } from '../ui/schema.js'
import { clockSchema, compileClock } from '../chrono/composition.js'
import { taskSchema } from '../tasks.js'
import { streamingSchema } from '../streaming/schema.js'
import { signalsSchema } from '../signals/schema.js'
import { measureSchema, measureKindSchema } from '../units/index.js'
import { trackSchema } from '../animation/track.js'
import { clipSchema } from '../animation/clip.js'
import { blendTreeSchema } from '../animation/tree.js'
import { playheadSchema } from '../animation/playhead.js'
import { skeletonSchema } from '../animation/joint.js'
import { rigSchema } from '../animation/rig.js'
import { fieldSchema } from '../field/scalar.js'
import { surfaceSchema } from '../field/surface.js'
import { trialsSchema, trialReportSchema } from '../trials/schema.js'
import { reportNodes } from '../trials/capture.js'
import { bundleSchema, querySchema, openCatalogs, type Catalogs } from '../game-data/index.js'
import { cursor } from './cursor.js'
import { linkedSuggestions, links } from './links.js'
import { descend, suggest, type Suggestion } from './suggest.js'
export type { Suggestion } from './suggest.js'
export type Definition = { path: SourcePath; start: number; end: number }
const linked = new Set<z.ZodType>([
  worldSchema,
  gameSchema,
  networkSchema,
  roomSchema,
  domainSchema,
  meterSchema,
  motionSchema,
  scenarioSchema,
  saveSchema,
  snapshotSchema,
  streamingSchema,
  trialsSchema,
  signalsSchema,
  measureSchema,
  fieldSchema,
  surfaceSchema,
  trackSchema,
  clipSchema,
  blendTreeSchema,
  playheadSchema,
  rigSchema,
  skeletonSchema,
])

const tagged = new Map<string, z.ZodType>([
  ['batch', eventBatchSchema],
  ['game.failures', failureReportSchema],
  ['network', networkSchema],
  ['everlight.room', roomSchema],
  ['domain', domainSchema],
  ['meter', meterSchema],
  ['verticalBody', motionSchema],
  ['scenario', scenarioSchema],
  ['everlight.save', saveSchema],
  ['everlight.snapshot', snapshotSchema],
  ['intent', intentSchema],
  ['scenario.edit', editSchema],
  ['behavior', behaviorSchema],
  ['persistence', persistenceSchema],
  ['plugins', pluginSchema],
  ['plugin.lock', pluginLockSchema],
  ['task', taskSchema],
  ['streaming', streamingSchema],
  ['trials', trialsSchema],
  ['signals', signalsSchema],
  ['scalarField', fieldSchema],
  ['surface', surfaceSchema],
  ['track', trackSchema],
  ['clip', clipSchema],
  ['blendTree', blendTreeSchema],
  ['skeleton', skeletonSchema],
  ['rig', rigSchema],
  ['playhead', playheadSchema],
  ...measureKindSchema.options.map((id): [string, z.ZodType] => [id, measureSchema]),
])
function schemaOf(doc: unknown, name: string) {
  if (Array.isArray(doc)) {
    const first = doc[0]?.kind
    if ((doc[0] && typeof doc[0] === 'object' && 'result' in doc[0]) || /\.trialReport\./.test(name))
      return trialReportSchema
    if (first === 'panel' || /\.ui\./.test(name)) return uiSchema
    if (first || /\.changes\./.test(name)) return changeSchema
    return replaySchema
  }
  if (doc && typeof doc === 'object') {
    if ('kind' in doc && typeof doc.kind === 'string' && tagged.has(doc.kind))
      return tagged.get(doc.kind)!
    if (/\.signals\./.test(name)) return signalsSchema
    if (/\.meter\./.test(name)) return meterSchema
    if (/\.motion\./.test(name)) return motionSchema
    if (/\.measure\./.test(name)) return measureSchema
    if (/\.surface\./.test(name)) return surfaceSchema
    if (/\.field\./.test(name)) return fieldSchema
    if (/\.track\./.test(name)) return trackSchema
    if (/\.clip\./.test(name)) return clipSchema
    if (/\.blendTree\./.test(name)) return blendTreeSchema
    if (/\.playhead\./.test(name)) return playheadSchema
    if (/\.rig\./.test(name)) return rigSchema
    if (/\.skeleton\./.test(name)) return skeletonSchema
    if ('terrain' in doc) return worldSchema
    if (('remaining' in doc && 'items' in doc) || /\.delivery\./.test(name)) return deliveryReportSchema
    if ('origin' in doc) return clockSchema
    if ('format' in doc) return bundleSchema
    if ('select' in doc) return querySchema
    if ('through' in doc || /\.recording\./.test(name)) return recordingSchema
  }
  return gameSchema
}

type Sources = {
  features?: GameLibrary & { catalog(): object }
  data?: Catalogs
  registry?: ReturnType<typeof createRegistry>
}
export function languageTools({ features, data, registry }: Sources = {}) {
  const tools = reviewer({ features, data })
  const schemas = new Map<z.ZodType, object>()
  let library: object | undefined
  let kinds: Map<string, string> | undefined
  // The authoring catalog follows registrations, including aliases. Do not
  // run arbitrary feature expansions on a partially edited payload.
  function featureKind(name: unknown) {
    if (!features || typeof name !== 'string') return
    if (!kinds) {
      library ??= features.catalog()
      const calls = descend(library, ['properties', 'compose', 'items', 'oneOf'])
      kinds = new Map()
      if (Array.isArray(calls))
        for (const call of calls) {
          const use = descend(call, ['properties', 'use', 'const'])
          const kind = descend(call, ['properties', 'options', 'x-everlight-kind'])
          if (typeof use === 'string' && typeof kind === 'string') kinds.set(use, kind)
        }
    }
    return kinds.get(name)
  }
  function diagnostics(doc: DeclarationText): readonly Diagnostic[] {
    const source = declarationSource(doc.text, doc.format, doc.name)
    const result = source.read()
    if (!result.ok) return source.diagnose(result.error)
    const schema = schemaOf(result.value, doc.name)
    if (linked.has(schema)) {
      const report = tools.validate(source)
      return report.ok ? [] : report.locations
    }
    try {
      if (schema === trialReportSchema) checkTree(result.value, reportNodes, 84)
      else checkTree(result.value)
      if (schema === clockSchema) compileClock(result.value)
      else if (schema === pluginSchema && registry) registry.link(result.value)
      else if (schema === bundleSchema) openCatalogs(result.value)
      else schema.parse(result.value)
      return []
    } catch (e) {
      return source.diagnose(asIssue(e, 'validation', 'language.invalid'))
    }
  }
  function definitions(doc: DeclarationText, offset: number): Result<Definition[]> {
    if (!Number.isInteger(offset) || offset < 0 || offset > doc.text.length)
      return err(issue('language.offset', { phase: 'validation', kind: 'rejection' }))
    return attempt(
      () => {
        const source = sourceText(doc.text, doc.format)
        const root = source.read()
        checkTree(root)
        const point = source.token(offset)
        if (!point) return []
        const references = links({ ...point, root }, featureKind)?.get(point.label)
        if (!references) return []
        const targets: Definition[] = []
        for (const path of references.paths.values()) {
          const span = source.range(path)
          if (span) targets.push({ path, start: span[0], end: span[1] })
        }
        return targets
      },
      'validation',
      'declaration.invalid',
    )
  }
  function complete(doc: DeclarationText, offset: number): Result<Suggestion[]> {
    if (!Number.isInteger(offset) || offset < 0 || offset > doc.text.length)
      return err(issue('language.offset', { phase: 'validation', kind: 'rejection' }))
    try {
      const point = cursor(doc, offset)
      if (!point) return ok([])
      const named = linkedSuggestions(point, doc.format === 'json', featureKind)
      if (named) return ok(named)
      const where = point.path.lastIndexOf('compose')
      if (
        features &&
        where >= 0 &&
        (['use', 'options'].includes(String(point.path[where + 2])) ||
          (point.path.length === where + 2 && schemaOf(point.root, doc.name) === gameSchema))
      ) {
        library ??= features.catalog()
        return ok(
          suggest(
            library,
            {
              ...point,
              root: descend(point.root, point.path.slice(0, where)),
              path: point.path.slice(where),
            },
            doc.format === 'json',
          ),
        )
      }
      const rule = schemaOf(point.root, doc.name)
      if (
        registry &&
        rule === pluginSchema &&
        !point.key &&
        point.path[0] === 'requires' &&
        point.path.length === 3
      ) {
        const field = point.path[2]
        const selected = descend(point.root, [...point.path.slice(0, 2), 'id'])
        const matches = registry.search()
        const values =
          field === 'id'
            ? matches.map((x) => x.id)
            : field === 'version'
              ? matches.filter((x) => x.id === selected).map((x) => x.version)
              : []
        if (values.length)
          return ok(suggest({ enum: values }, { ...point, path: [] }, doc.format === 'json'))
      }
      let schema = schemas.get(rule)
      if (!schema) {
        schema = rule.toJSONSchema({ io: 'input' })
        schemas.set(rule, schema)
      }
      return ok(suggest(schema, point, doc.format === 'json'))
    } catch (e) {
      return err(asIssue(e, 'validation', 'language.completion'))
    }
  }
  return Object.freeze({ complete, diagnostics, definitions })
}
