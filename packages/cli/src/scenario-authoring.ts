import { z } from 'zod'
import {
  asIssue,
  clockSchema,
  compileScenario,
  cueAt,
  instant,
  resolveTime,
  scenarioResult,
  sourceSchema,
  wiringSchema,
  type SourcePath,
} from './core.js'
import { passThrough, readFile } from './contracts.js'
import {
  comparisonInputs,
  located,
  readOperand,
  readSource,
  relocateProjection,
  type SourceDocument,
  type Diagnose,
} from './input.js'
import { mapSources } from './locations.js'
import { author, elapsed, scenarioSources } from './program.js'
import { inputFile, reject, text, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

const { compose, inputs, seed, schemaVersion } = sourceSchema.shape
const call = compose.element
const entry = inputs.unwrap().element
const cue = entry.options[0]
const part = z.union([call, wiringSchema, entry])
type Story = z.output<typeof sourceSchema>
type Part = z.output<typeof part>
export const storySchemas = { 'scenario-part': z.union([part, z.array(part)]), 'scenario-call': call }

function moment(raw: string) {
  if (/^\d{4}-/.test(raw)) {
    try {
      resolveTime(instant(raw))
    } catch (error) {
      reject(
        'time.invalid',
        ['arguments', 'at'],
        '달력 시각을 확인하세요.',
        { value: raw },
        asIssue(error, 'validation', 'clock.invalid'),
      )
    }
    return raw
  }
  const time = elapsed(raw)
  return Number.isFinite(Number(raw)) ? time : raw
}
export const cueResource: Resource = {
  kind: 'cue',
  aliases: ['cues'],
  summary: 'An event scheduled in a scenario by elapsed or calendar time',
  schemas: { cue, 'scenario-input': entry },
  operations: [
    operation({
      effect: 'read',
      permissions: ['read'],
      verb: 'create',
      summary: 'Schedule one event and preserve its calendar or duration spelling',
      args: z.strictObject({
        at: text,
        event: cue.shape.event,
        entity: cue.shape.entity,
        value: cue.shape.value,
        passThrough,
      }),
      result: cue,
      run(_, args) {
        return cueAt(moment(args.at), args.event, args.value, args.entity)
      },
    }),
  ],
}

type Site = { doc: SourceDocument; path: SourcePath }
// The scenario builder partitions parts by role without changing within-role
// order. Track their source indices; only the engine expands features, looks
// up catalog rows, links signals and orders the final game inputs.
function locations(
  base: SourceDocument,
  previous: Story | undefined,
  extra: SourceDocument,
  additions: Part[],
) {
  const calls = new Map<number, number>(),
    cues = new Map<number, number>()
  const bindings = new Map<number, [number, number]>()
  let name = previous?.wiring?.id
  let first: number | undefined, conflict: number | undefined
  const start = previous?.wiring?.bindings.length ?? 0
  for (const [i, item] of additions.entries()) {
    if ('use' in item) calls.set((previous?.compose.length ?? 0) + calls.size, i)
    else if ('kind' in item) {
      first ??= i
      name ??= item.id
      if (item.id !== name) conflict ??= i
      for (const j of item.bindings.keys()) bindings.set(start + bindings.size, [i, j])
    } else cues.set((previous?.inputs.length ?? 0) + cues.size, i)
  }
  function added(index: number, path: SourcePath): Site {
    return { doc: extra, path: Array.isArray(extra.value) ? [index, ...path] : path }
  }
  const generated = new Map<string, (path: SourcePath) => Site | undefined>()
  function original(path: SourcePath): Site | undefined {
    const [key, i, ...tail] = path
    // A limit on a collection spanning several sources has no single site.
    if (
      (i === undefined && ((key === 'compose' && calls.size) || (key === 'inputs' && cues.size))) ||
      (key === 'wiring' && i === 'bindings' && !tail.length && bindings.size)
    )
      return
    if (key === 'entities' || key === 'systems') return generated.get(key + '.' + i)?.(path)
    if ((key === 'compose' || key === 'inputs') && typeof i === 'number') {
      const index = (key === 'compose' ? calls : cues).get(i)
      if (index !== undefined) return added(index, tail)
    }
    if (key === 'wiring') {
      if (i === 'id' && conflict !== undefined) return added(conflict, ['id'])
      if (i === 'bindings' && typeof tail[0] === 'number') {
        const pos = bindings.get(tail[0])
        if (pos) return added(pos[0], ['bindings', pos[1], ...tail.slice(1)])
      }
      if (!previous?.wiring && first !== undefined) return added(first, path.slice(1))
    }
    if (previous) return { doc: base, path }
    if (key === 'clock') return { doc: base, path: path.slice(1) }
  }
  const traceSource: SourceDocument['trace'] = (key, i, origin, project) => {
    const site = original(origin)
    if (!site) return
    // A feature's projected suffix belongs to its original call. Wiring
    // can span both documents and chooses its own binding on each lookup.
    const binding = origin[0] === 'wiring' && project
    site.doc.trace(
      key,
      i,
      site.path,
      binding ? undefined : relocateProjection(project, origin, site.path),
    )
    generated.set(key + '.' + i, (path) => (binding ? original(binding(path)) : { doc: site.doc, path }))
  }
  const entries = mapSources(base.diagnose, (path) => {
    const site = original(path)
    if (site) return { diagnose: site.doc.diagnose, path: site.path }
  })
  const diagnose: Diagnose = (error) => {
    const site = original(error.path)
    if (!site) return []
    // Feature causes use paths relative to the invocation's options. Let the
    // engine locate the entire tree at once, keeping each executable path.
    if (error.code === 'feature.expand' || error.code === 'feature.assemble')
      return site.doc
        .diagnose({ ...error, path: site.path })
        .map((item, i) => (i === 0 ? { ...item, path: error.path } : item))
    return entries(error)
  }
  return { traceSource, diagnose }
}

const options = { ...author, passThrough }
const create = z.strictObject({
  ...options,
  clock: inputFile('Scenario clock (- for stdin)'),
  seed: seed.unwrap().optional(),
  schemaVersion,
})
const append = z.strictObject({
  ...options,
  with: inputFile('Scenario call, wiring, input or array of parts (- for stdin)'),
})
type Args = z.output<typeof create> | z.output<typeof append>
async function build(env: Environment, args: Args) {
  const files = comparisonInputs(env)
  const base =
    'clock' in args ? await readOperand(files, args.clock, 'clock') : await readSource(files, args)
  const config =
    'clock' in args
      ? {
          clock: base.interpret(clockSchema.parse),
          ...(args.seed !== undefined && { seed: args.seed }),
          ...(args.schemaVersion !== undefined && { schemaVersion: args.schemaVersion }),
        }
      : base.interpret((raw) => {
          if (raw && typeof raw === 'object' && 'game' in raw)
            reject(
              'scenario.source',
              ['game'],
              '배포용 IR에는 기능 호출 목록이 없습니다. 원본 시나리오를 지정하세요.',
            )
          return sourceSchema.parse(raw)
        })
  const previous = 'compose' in config ? config : undefined
  const extra =
    'clock' in args ? await readSource(files, args) : await readOperand(files, args.with, 'with')
  const additions = extra.interpret((raw) =>
    Array.isArray(raw) ? z.array(part).parse(raw) : [part.parse(raw)],
  )
  const { diagnose, traceSource } = locations(base, previous, extra, additions)
  const doc = located(diagnose, () => unwrap(scenarioResult(config, additions)))
  const sources = await scenarioSources(files, args)
  located(diagnose, () => compileScenario(doc, { ...sources, traceSource }))
  return doc
}
export const storyRecipes = [
  operation({
    ...readFile,
    verb: 'create',
    summary: 'Create and link a scenario from a clock and ordered parts',
    args: create,
    result: sourceSchema,
    run: ({ env }, args) => build(env, args),
  }),
  operation({
    ...readFile,
    verb: 'compose',
    summary: 'Append features, wiring or inputs and link the combined scenario',
    args: append,
    result: sourceSchema,
    run: ({ env }, args) => build(env, args),
  }),
]
