/**
 * Completion, definitions and diagnostics for declaration files, for editors and language
 * servers.
 * @module
 */
import type { z } from 'zod'
import { declarationSource, type Diagnostic } from '../authoring.js'
import { sourceText } from '../source-text.js'
import { checkGameTree } from '../composition/game-tree.js'
import { checkTree, descend } from '../declarations.js'
import {
  gameSchema,
  deliveryReportSchema,
  replaySchema,
  recordingSchema,
  changeSchema,
  snapshotSchema,
  type GameLibrary,
} from '../composition/index.js'
import { asIssue, attempt, err, issue, ok, type SourcePath, type Result } from '../result.js'
import { reviewer, type DeclarationText } from '../review.js'
import { worldSchema } from '../world.js'
import { compileModel } from '../modeling/compile.js'
import { openModelSource } from '../modeling/evaluate.js'
import { checked, modelSourceSchema } from '../modeling/source.js'
import { modelSchema } from '../modeling/schema.js'
import { networkSchema } from '../network/schema.js'
import { roomSchema } from '../network/room-state.js'
import { domainSchema } from '../domains/schema.js'
import { meterSchema } from '../domains/audio.js'
import { motionSchema } from '../domains/motion.js'
import { scenarioSchema } from '../scenario.js'
import { saveSchema } from '../persistence/schema.js'
import { pluginSchema } from '../plugins/schema.js'
import type { registry as createRegistry } from '../plugins/index.js'
import { uiSchema } from '../ui/schema.js'
import { clockSchema, compileClock } from '../chrono/composition.js'
import { streamingSchema } from '../streaming/schema.js'
import { signalsSchema } from '../signals/schema.js'
import { measureSchema } from '../units/index.js'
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
import { controllerSchema, compileController } from '../physics/index.js'
import { audioGraphSchema, compileAudioGraph, musicSchema, soundtrackSchema } from '../audio/index.js'
import { vfxSchema, vfxSequenceSchema } from '../vfx/index.js'
import { compileInspector, inspectorSchema } from '../inspection/index.js'
import { bundleSchema, querySchema, openCatalogs, type Catalogs } from '../game-data/index.js'
import { schemaSetSchema, standardSchemas, type SchemaPlan } from '../schemas/index.js'
import { cursor } from './cursor.js'
import { featureLookup } from './feature-links.js'
import { linkedSuggestions, links } from './links.js'
import { suggest, type Suggestion } from './suggest.js'
export type { Suggestion } from './suggest.js'
export type Definition = { path: SourcePath; start: number; end: number }
// Validate references, ordering and units without playing a single frame.
const staticChecks = new Map<z.ZodType, (input: unknown) => unknown>([
  [modelSchema, compileModel],
  [modelSourceSchema, (input) => checked(openModelSource(input))],
  [clockSchema, compileClock],
  [controllerSchema, compileController],
  [audioGraphSchema, compileAudioGraph],
  [bundleSchema, openCatalogs],
  [inspectorSchema, compileInspector],
])
const linked = new Set<z.ZodType>([
  worldSchema,
  musicSchema,
  soundtrackSchema,
  vfxSchema,
  vfxSequenceSchema,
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

/** Untagged older documents still support content-based selection. A
 * registered kind wins over the file name, including during a rename. */
function infer(doc: unknown) {
  if (Array.isArray(doc)) {
    const first = doc[0]?.kind
    if (doc[0] && typeof doc[0] === 'object' && 'result' in doc[0]) return trialReportSchema
    if (first === 'panel') return uiSchema
    return first ? changeSchema : replaySchema
  }
  if (doc && typeof doc === 'object') {
    if ('terrain' in doc) return worldSchema
    if ('remaining' in doc && 'items' in doc) return deliveryReportSchema
    if ('origin' in doc) return clockSchema
    if ('format' in doc) return bundleSchema
    if ('select' in doc) return querySchema
    if ('through' in doc) return recordingSchema
  }
  return gameSchema
}

type Sources = {
  features?: GameLibrary & { catalog(): object }
  data?: Catalogs
  registry?: ReturnType<typeof createRegistry>
  schemas?: SchemaPlan
}
export function languageTools({
  features,
  data,
  registry,
  schemas: catalog = standardSchemas,
}: Sources = {}) {
  function schemaOf(doc: unknown, name: string): z.ZodType {
    const tag = doc && typeof doc === 'object' && 'kind' in doc ? doc.kind : undefined
    const selected = catalog.match(tag, name)
    const schema = selected ? catalog.validator(selected.id)! : infer(doc)
    // Both entity games and 3D models use .model.{json,yaml}. Keep invalid
    // game fields in the game validator so diagnostics target the right token.
    if (
      schema === modelSchema &&
      doc &&
      typeof doc === 'object' &&
      !('kind' in doc) &&
      'entities' in doc &&
      'systems' in doc
    )
      return gameSchema
    return schema
  }
  const tools = reviewer({ features, data })
  const schemas = new Map<z.ZodType, object>()
  let library: object | undefined
  const lookup = featureLookup(() => (library ??= features?.catalog()))
  function diagnostics(doc: DeclarationText): readonly Diagnostic[] {
    const source = declarationSource(doc.text, doc.format, doc.name)
    const result = source.read()
    if (!result.ok) return source.diagnose(result.error)
    const schema = schemaOf(result.value, doc.name)
    if (schema === schemaSetSchema) {
      const linked = catalog.link(result.value)
      return linked.ok ? [] : source.diagnose(linked.error)
    }
    if (linked.has(schema)) {
      const report = tools.validate(source)
      return report.ok ? [] : report.locations
    }
    try {
      if (schema === trialReportSchema) checkTree(result.value, reportNodes, 84)
      else checkGameTree(result.value)
      const check = staticChecks.get(schema)
      if (check) check(result.value)
      else if (schema === pluginSchema && registry) registry.link(result.value)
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
        checkGameTree(root)
        const point = source.token(offset)
        if (!point) return []
        const references = links({ ...point, root }, lookup)?.get(point.label)
        if (!references) return []
        const targets: Definition[] = []
        for (const path of references.paths.values()) {
          const span = source.range(path, references.key)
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
      // A YAML entry after "-" or a flow comma may start a mapping or
      // contain one scalar. Resolve typed scalar references before offering
      // object keys, preserving the exact token range in either case.
      const scalar =
        doc.format === 'yaml' && point.key && !point.colon && typeof point.path.at(-1) === 'number'
          ? { ...point, key: false }
          : undefined
      if (scalar) {
        const values = linkedSuggestions(scalar, false, lookup)
        if (values) return ok(values)
      }
      const named = linkedSuggestions(point, doc.format === 'json', lookup)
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
        rule === schemaSetSchema &&
        !point.key &&
        point.path.at(-1) === 'key' &&
        descend(point.root, [...point.path.slice(0, -1), 'kind']) === 'useSchema'
      ) {
        return ok(suggest({ enum: [...catalog.keys] }, { ...point, path: [] }, doc.format === 'json'))
      }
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
      const choices = suggest(schema, point, doc.format === 'json')
      return ok(scalar && !choices.length ? suggest(schema, scalar, false) : choices)
    } catch (e) {
      return err(asIssue(e, 'validation', 'language.completion'))
    }
  }
  return Object.freeze({ complete, diagnostics, definitions })
}
