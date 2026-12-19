import type { z } from 'zod'
import { declarationSource, type Diagnostic } from '../authoring.js'
import { checkTree } from '../declarations.js'
import {
  gameSchema,
  replaySchema,
  changeSchema,
  snapshotSchema,
  type GameLibrary,
} from '../composition/index.js'
import { asIssue, err, issue, ok, type Result } from '../result.js'
import { reviewer, type DeclarationText } from '../review.js'
import { worldSchema } from '../world.js'
import { networkSchema } from '../network/schema.js'
import { domainSchema } from '../domains/schema.js'
import { scenarioSchema } from '../scenario.js'
import { saveSchema, persistenceSchema } from '../persistence/schema.js'
import { intentSchema, editSchema } from '../intent/schema.js'
import { behaviorSchema } from '../ai/schema.js'
import { uiSchema } from '../ui/schema.js'
import { clockSchema, compileClock } from '../chrono/composition.js'
import { taskSchema } from '../tasks.js'
import { bundleSchema, querySchema, openCatalogs, type Catalogs } from '../game-data/index.js'
import { cursor } from './cursor.js'
import { descend, suggest, type Suggestion } from './suggest.js'
export type { Suggestion } from './suggest.js'
const linked = new Set<z.ZodType>([
  worldSchema,
  gameSchema,
  networkSchema,
  domainSchema,
  scenarioSchema,
  saveSchema,
  snapshotSchema,
])

const tagged = new Map<string, z.ZodType>([
  ['network', networkSchema],
  ['domain', domainSchema],
  ['scenario', scenarioSchema],
  ['everlight.save', saveSchema],
  ['everlight.snapshot', snapshotSchema],
  ['intent', intentSchema],
  ['scenario.edit', editSchema],
  ['behavior', behaviorSchema],
  ['persistence', persistenceSchema],
  ['task', taskSchema],
])
function schemaOf(doc: unknown, name: string) {
  if (Array.isArray(doc)) {
    const first = doc[0]?.kind
    if (first === 'panel' || /\.ui\./.test(name)) return uiSchema
    if (first || /\.changes\./.test(name)) return changeSchema
    return replaySchema
  }
  if (doc && typeof doc === 'object') {
    if ('kind' in doc && typeof doc.kind === 'string' && tagged.has(doc.kind))
      return tagged.get(doc.kind)!
    if ('terrain' in doc) return worldSchema
    if ('origin' in doc) return clockSchema
    if ('format' in doc) return bundleSchema
    if ('select' in doc) return querySchema
  }
  return gameSchema
}

type Sources = { features?: GameLibrary & { catalog(): object }; data?: Catalogs }
export function languageTools({ features, data }: Sources = {}) {
  const tools = reviewer({ features, data })
  const definitions = new Map<z.ZodType, object>()
  let library: object | undefined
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
      checkTree(result.value)
      if (schema === clockSchema) compileClock(result.value)
      else if (schema === bundleSchema) openCatalogs(result.value)
      else schema.parse(result.value)
      return []
    } catch (e) {
      return source.diagnose(asIssue(e, 'validation', 'language.invalid'))
    }
  }
  function complete(doc: DeclarationText, offset: number): Result<Suggestion[]> {
    if (!Number.isInteger(offset) || offset < 0 || offset > doc.text.length)
      return err(issue('language.offset', { phase: 'validation', kind: 'rejection' }))
    try {
      const point = cursor(doc, offset)
      if (!point) return ok([])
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
      let schema = definitions.get(rule)
      if (!schema) {
        schema = rule.toJSONSchema({ io: 'input' })
        definitions.set(rule, schema)
      }
      return ok(suggest(schema, point, doc.format === 'json'))
    } catch (e) {
      return err(asIssue(e, 'validation', 'language.completion'))
    }
  }
  return Object.freeze({ complete, diagnostics })
}
