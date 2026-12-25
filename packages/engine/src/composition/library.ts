import { z } from 'zod'
import { checkGameParts } from './game-tree.js'
import { checkTree, freeze } from '../declarations.js'
import { checkedPath, resolveOrigin } from '../origin.js'
import type { Query } from '../game-data/schema.js'
import { asIssue, attempt, EngineFault, issue, resultSchema, type Result } from '../result.js'
import { defineFeature, type FeatureSource, type GamePart } from './dsl.js'
import { assembleGame } from './assembly.js'
import type { SourcePath } from '../result.js'

type ExpandedPart = (
  call: number,
  part: number,
  sourcePath?: FeatureSource['sourcePath'],
  offset?: number,
  options?: unknown,
) => void
export type GameLibrary = { expand(document: unknown, record?: ExpandedPart): readonly GamePart[] }
export type TraceSource = (
  group: 'entities' | 'systems',
  index: number,
  origin: SourcePath,
  // One generated controller may represent multiple source declarations.
  project?: (path: SourcePath) => SourcePath,
) => void

/** Expand a document that lists features and options into a game declaration. An optional observer
 * keeps source locations in the authoring process only. */
export function expandGame(features: GameLibrary, document: unknown, trace?: TraceSource) {
  const calls: number[] = []
  const maps: Array<(path: SourcePath) => SourcePath | undefined> = []
  const authored = new Map<number, unknown>()
  const parts = features.expand(document, (call, part, project, offset = 0, options) => {
    calls[part] = call
    if (trace && project) {
      // Capture once per invocation, never on the execution path. A later
      // edit by the caller must not move a previously compiled diagnostic.
      if (!authored.has(call)) authored.set(call, freeze(structuredClone(options)))
      const input = authored.get(call)
      maps[part] = (path) => project(path, offset, input)
    }
  })
  try {
    return assembleGame(
      parts,
      trace &&
        ((group, index, part, local) => {
          const call = calls[part]
          if (call === undefined) return
          const origin = ['compose', call, 'options']
          const project = maps[part]
          trace(
            group,
            index,
            origin,
            project &&
              ((path) => {
                const suffix = project([group, local, ...path.slice(2)])
                return suffix === undefined ? origin : [...origin, ...checkedPath(suffix)]
              }),
          )
        }),
    )
  } catch (error) {
    if (!(error instanceof EngineFault)) throw error
    const [root, index] = error.data.path
    if (root !== 'parts' || typeof index !== 'number' || calls[index] === undefined) throw error
    throw new EngineFault(
      issue('feature.assemble', {
        kind: error.data.kind,
        phase: 'compile',
        path: ['compose', calls[index], 'options'],
        context: { part: index },
        cause: error.data,
      }),
    )
  }
}

const index = z.int().nonnegative()
export const expansionHistorySchema = z.strictObject({
  kind: z.literal('game.expansion'),
  version: z.literal(1),
  steps: z.array(
    z.strictObject({
      group: z.enum(['entities', 'systems']),
      index,
      origin: z.tuple([z.literal('compose'), index, z.literal('options')]),
      change: z.discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('add') }),
        z.strictObject({ kind: z.literal('replace'), previous: index }),
      ]),
    }),
  ),
})
export type ExpansionHistory = z.infer<typeof expansionHistorySchema>

/** Like expandGame, but also records which feature added or replaced each part. Preserve each
 * layer of an assembled game. Only the data in history travels with an authoring report. Source
 * projections stay with the host and can be queried for a superseded layer without invoking an
 * expansion a second time. */
export function expandGameWithHistory(features: GameLibrary, document: unknown) {
  const history: ExpansionHistory = { kind: 'game.expansion', version: 1, steps: [] }
  const projects: Array<Parameters<TraceSource>[3]> = []
  const latest: Record<'entities' | 'systems', number[]> = { entities: [], systems: [] }
  const ir = expandGame(features, document, (group, index, origin, project) => {
    const previous = latest[group][index]
    latest[group][index] = history.steps.length
    history.steps.push({
      group,
      index,
      origin: ['compose', origin[1] as number, 'options'],
      change: previous === undefined ? { kind: 'add' } : { kind: 'replace', previous },
    })
    projects.push(project)
  })
  function sourceOf(path: SourcePath, step?: number) {
    const checked = checkedPath(path)
    const [group, index] = checked
    if ((group !== 'entities' && group !== 'systems') || typeof index !== 'number') return
    const at = step ?? latest[group][index]
    if (!Number.isSafeInteger(at)) return
    const entry = history.steps[at]
    if (!entry || entry.group !== group || entry.index !== index) return
    return freeze({ step: at, ...resolveOrigin(checked, entry.origin, projects[at]) })
  }
  return Object.freeze({ ir: freeze(ir), history: freeze(history), sourceOf })
}

type Feature = FeatureSource & { readonly declaration: z.ZodType }
type Member<T> = T extends readonly (infer U)[] ? U : T
const response = resultSchema(z.unknown())

/** Like defineFeature, but expand returns a Result and errors are returned as data. The options
 * and output are data, even for a host-supplied feature. A malformed result is a contract
 * violation, never a game rejection. */
export function defineFeatureResult<S extends z.ZodType, T>(
  schema: S,
  expand: (config: z.output<S>) => Result<T>,
  { sourcePath }: FeatureSource = {},
) {
  const feature = defineFeature(schema, (options) => {
    const value = expand(options)
    let parsed
    try {
      checkGameParts(value)
      parsed = response.parse(value)
    } catch {
      throw new EngineFault(issue('feature.invalidResult', { kind: 'invariant', phase: 'compile' }))
    }
    if (!parsed.ok) throw new EngineFault(parsed.error)
    return parsed.value as T
  })
  return Object.assign(
    (input: z.input<S>) => attempt(() => feature(input), 'compile', 'feature.failed'),
    { schema, declaration: feature.declaration, ...(sourcePath && { sourcePath }) },
  )
}

/** Register features by name so that a JSON document can use them. The host provides trusted
 * expansions. A document only supplies their registered names and data. Each option schema parses
 * and expands once. */
export function library<const Features extends Record<string, Feature>>(features: Features) {
  type Output = Member<z.output<Features[keyof Features]['declaration']>>
  const entries = Object.entries(features)
  const sources = new Map(entries.map(([name, feature]) => [name, feature.sourcePath]))
  if (!entries.length) throw new Error('기능을 하나 이상 등록하세요.')
  const [first, ...rest] = entries.map(([name, feature]) =>
    z.strictObject({
      use: z.literal(name),
      options: feature.declaration,
    }),
  )
  const call = z.discriminatedUnion('use', [first, ...rest])
  const schema = z.strictObject({
    version: z.literal(1),
    compose: z.array(call).min(1).max(1024),
  })
  const envelope = schema.extend({ compose: z.array(z.unknown()).min(1).max(1024) })
  function expand(document: unknown, record?: ExpandedPart): readonly Output[] {
    checkTree(document)
    const calls = envelope.parse(document).compose
    const problems: z.core.$ZodIssue[] = []
    const values: Output[] = []
    // Isolate each transform so thrown faults keep the call site. Parsing the
    // entire declaration again to discover the index would replay expansions.
    for (const [index, input] of calls.entries()) {
      try {
        const parsed = call.safeParse(input)
        if (!parsed.success) {
          for (const item of parsed.error.issues)
            problems.push({ ...item, path: ['compose', index, ...item.path] })
          continue
        }
        const parts: unknown = parsed.data.options
        checkGameParts(parts)
        const start = values.length
        if (Array.isArray(parts)) for (const part of parts) values.push(part)
        else values.push(parts as Output)
        if (record) {
          const project = sources.get(parsed.data.use)
          const options = (input as { options?: unknown }).options
          for (let part = start; part < values.length; part++)
            record(index, part, project, part - start, options)
        }
      } catch (error) {
        const cause = asIssue(error, 'compile', 'feature.failed')
        const use =
          input && typeof input === 'object' && 'use' in input && typeof input.use === 'string'
            ? input.use
            : ''
        throw new EngineFault(
          issue('feature.expand', {
            kind: cause.kind,
            phase: 'compile',
            path: ['compose', index, 'options'],
            context: { use },
            cause,
          }),
        )
      }
    }
    if (problems.length) throw new z.ZodError(problems)
    checkGameParts(values)
    return Object.freeze(values)
  }
  const describe = () =>
    entries.map(([use, feature]) => ({
      use,
      input: feature.declaration.toJSONSchema({ io: 'input' }),
    }))
  let documents: ReturnType<typeof describe> | undefined
  return {
    search(text = '') {
      const terms = text.toLowerCase().trim().split(/\s+/)
      documents ??= freeze(describe())
      return documents.filter(({ use, input }) => {
        const fields = [use, input.description, ...Object.keys(input.properties ?? {})]
          .join(' ')
          .toLowerCase()
        return terms.every((term) => fields.includes(term))
      })
    },
    catalog: () => schema.toJSONSchema({ io: 'input' }),
    /** Keep feature names and their authoring types together until expansion. */
    use<K extends keyof Features & string>(use: K, options: z.input<Features[K]['declaration']>) {
      return { use, options }
    },
    from<K extends keyof Features & string>(use: K, from: Query) {
      return { use, from }
    },
    expand,
    expandResult(document: unknown) {
      return attempt(() => expand(document), 'compile', 'feature.invalid')
    },
  }
}
