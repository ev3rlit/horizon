/**
 * Combine a game with scheduled inputs, seed and data into a playable, repeatable scenario.
 * @module
 */
import { z } from 'zod'
import {
  clockSchema,
  compileClock,
  duration,
  instant,
  instantSchema,
  seconds,
  type ClockSpec,
  type InstantSpec,
} from './chrono/index.js'
import type { Part } from './composition/dsl.js'
import { resolveOrigin } from './origin.js'
import { withParts, type ResultPart } from './composition/parts.js'
import { expandGame, type GameLibrary, type TraceSource } from './composition/library.js'
import { CompositionError, ticks } from './composition/plan.js'
import { checkValue, missingTarget } from './composition/fields.js'
import {
  gameSchema,
  inputSchema,
  replaySchema,
  type GameInput,
  type EventValue,
  type Seconds,
} from './composition/schema.js'
import { compileGame } from './composition/game-compiler.js'
import {
  compileSignalsResult,
  signals,
  wiringSchema,
  type Wiring,
  type SignalLink,
} from './signals/index.js'
import { querySchema, type Query } from './game-data/schema.js'
import type { Catalogs } from './game-data/catalog.js'
import { checkGameTree } from './composition/game-tree.js'
import { freeze } from './declarations.js'
import { attempt, EngineFault, type Result } from './result.js'
import type { CompileOptions } from './composition/algebra.js'

const header = {
  kind: z.literal('scenario'),
  version: z.literal(1),
  clock: clockSchema,
  seed: z.int().min(0).max(0xffffffff).default(0),
}
const use = z.string().min(1).max(128)
const feature = z.union([
  z.strictObject({ use, options: z.json() }),
  z.strictObject({ use, from: querySchema }),
])
const scheduled = inputSchema.extend({
  at: z.union([inputSchema.shape.at, z.string().min(1).max(128), instantSchema]),
})
const orders = z.strictObject({ from: querySchema })
const orderRow = scheduled.extend({ id: z.union([z.string(), z.number()]).optional() })
export const sourceSchema = z.strictObject({
  ...header,
  schemaVersion: z.int().positive().optional(),
  wiring: wiringSchema.optional(),
  compose: z.array(feature).min(1).max(1024),
  inputs: z
    .array(z.union([scheduled, orders]))
    .max(4096)
    .default([]),
})
const programSchema = z.strictObject({ ...header, game: gameSchema, inputs: replaySchema })
export const scenarioSchema = z.union([sourceSchema, programSchema])
export type Scenario = z.infer<typeof sourceSchema>
export type ScenarioIR = z.infer<typeof programSchema>

type Config = { clock: ClockSpec; seed?: number; schemaVersion?: number }
type Call = { use: string; options: unknown } | { use: string; from: Query }
export type Moment = Seconds | InstantSpec | string
export type ScenarioPart = Call | Wiring | z.infer<typeof scheduled> | z.infer<typeof orders>

/** Calendar and catalog references are resolved during authoring, never on the hot path. */
export const cueAt = (at: Moment, event: string, value: EventValue = 1, entity?: string) =>
  entity === undefined ? { at, event, value } : { at, event, value, entity }
export const cuesFrom = (from: Query) => ({ from })

export function scenario(base: Config | Scenario, ...parts: Part<ScenarioPart>[]): Scenario {
  const compose: Call[] = 'compose' in base ? [...base.compose] : []
  const inputs = 'inputs' in base ? [...base.inputs] : []
  const previous = 'wiring' in base ? base.wiring : undefined
  let wiring = previous && { ...previous, bindings: [...previous.bindings] }
  for (const part of parts.flat()) {
    if ('use' in part) compose.push(part)
    else if ('kind' in part) {
      if (part.kind !== 'wiring' || !Array.isArray(part.bindings)) wiringSchema.parse(part)
      if (wiring && wiring.id !== part.id)
        throw new CompositionError(
          ['wiring', 'id'],
          '한 시나리오의 연결 그룹에는 같은 이름이 필요합니다.',
          'signal.group',
          'validation',
        )
      wiring ??= { ...part, bindings: [] }
      for (const binding of part.bindings) wiring.bindings.push(binding)
    } else inputs.push(part)
  }
  const doc = { ...base, version: 1, kind: 'scenario', compose, inputs, ...(wiring && { wiring }) }
  checkGameTree(doc)
  return freeze(sourceSchema.parse(doc))
}

export function scenarioResult(
  base: Config | Scenario | Result<Config | Scenario>,
  ...parts: ResultPart<ScenarioPart>[]
) {
  return withParts<Config | Scenario | ScenarioPart, Scenario>([base, ...parts], ([config, ...items]) =>
    scenario(config as Config | Scenario, items as ScenarioPart[]),
  )
}

export type ScenarioSources = CompileOptions & {
  data?: Catalogs
  features?: GameLibrary
  traceSource?: TraceSource
}
export const compileScenarioResult = (document: unknown, sources?: ScenarioSources) =>
  attempt(() => compileScenario(document, sources), 'compile', 'scenario.invalid')
type Path = (string | number)[]
function atPath<T>(path: Path, read: () => T): T {
  try {
    return read()
  } catch (error) {
    if (error instanceof z.ZodError)
      throw new z.ZodError(error.issues.map((issue) => ({ ...issue, path: [...path, ...issue.path] })))
    if (error instanceof CompositionError) throw error
    throw new CompositionError(path, (error as Error).message)
  }
}

/** Resolve all external reads before publishing the self-contained game and replay.
 * An exported program can be opened without a library, a catalog or a filesystem. */
export function compileScenario(
  document: unknown,
  { data, features, traceSource, ...options }: ScenarioSources = {},
) {
  checkGameTree(document)
  // Select one exact schema so authoring diagnostics keep their original paths.
  const doc =
    document && typeof document === 'object' && 'game' in document
      ? programSchema.parse(document)
      : sourceSchema.parse(document)
  const clock = atPath(['clock'], () => compileClock(doc.clock))
  const elapsedAt = (value: z.infer<typeof scheduled>['at']) => {
    if (typeof value === 'number') return seconds(value)
    if (typeof value === 'string')
      return /^\d{4}-/.test(value) ? clock.elapsedAt(instant(value)) : duration(value)
    return clock.elapsedAt(value)
  }
  function select(query: Query, path: Path) {
    const version = 'schemaVersion' in doc ? doc.schemaVersion : undefined
    if (version === undefined)
      throw new CompositionError(['schemaVersion'], '카탈로그 버전이 필요합니다.')
    if (!data) throw new CompositionError(path, '게임 데이터 카탈로그가 필요합니다.')
    if (data.schemaVersion !== version)
      throw new CompositionError(
        ['schemaVersion'],
        '카탈로그 버전 불일치 · ' + data.schemaVersion + ' ≠ ' + version,
      )
    const rows = atPath(path, () => data.query(query))
    if (!rows.length)
      throw new CompositionError(path, '조회한 행이 없습니다. ' + query.select.collection)
    return rows
  }
  type Origin = { path: Path; project?: (path: Path) => Path }
  const origins: { entities: Origin[]; systems: Origin[] } = { entities: [], systems: [] }
  function expand(source: Scenario) {
    if (!features) throw new CompositionError(['compose'], '기능 라이브러리가 필요합니다.')
    const calls: { use: string; options: unknown }[] = []
    const paths: Path[] = []
    for (const [i, call] of source.compose.entries()) {
      if ('from' in call) {
        const path = ['compose', i, 'from']
        const rows = select(call.from, path)
        if (calls.length + rows.length > 1024)
          throw new CompositionError(path, '기능은 1,024개까지 확장할 수 있습니다.')
        for (const [j, row] of rows.entries()) {
          calls.push({ use: call.use, options: row })
          paths.push([...path, j])
        }
      } else {
        if (calls.length >= 1024)
          throw new CompositionError(['compose', i], '기능은 1,024개까지 확장할 수 있습니다.')
        calls.push(call)
        paths.push(['compose', i, 'options'])
      }
    }
    try {
      return expandGame(
        features,
        { version: 1, compose: calls },
        traceSource || source.wiring
          ? (group, index, path, project) => {
              const call = path[1]
              if (typeof call !== 'number' || !paths[call]) return
              const origin = paths[call]
              // Expansion reports the flattened call. Preserve the selected
              // row while keeping the feature's own relative projection.
              const original =
                project && ((generated: Path) => [...origin, ...project(generated).slice(path.length)])
              if (source.wiring) origins[group][index] = { path: origin, project: original }
              traceSource?.(
                group,
                index + Number(!!source.wiring && group === 'entities'),
                origin,
                original,
              )
            }
          : undefined,
      )
    } catch (error) {
      if (
        error instanceof EngineFault &&
        (error.data.code === 'feature.expand' || error.data.code === 'feature.assemble')
      ) {
        const [group, index, key, ...tail] = error.data.path
        if (group === 'compose' && typeof index === 'number' && paths[index] && key === 'options')
          throw new EngineFault({ ...error.data, path: [...paths[index], ...tail] })
      }
      if (!(error instanceof z.ZodError)) throw error
      // A query may have expanded to several features. Preserve the authoring
      // index and row offset in the diagnostic, not the flattened call index.
      throw new z.ZodError(
        error.issues.map((issue) => {
          const [group, index, key, ...tail] = issue.path
          if (group !== 'compose' || typeof index !== 'number' || !paths[index]) return issue
          const path = paths[index]
          return {
            ...issue,
            path: key === 'options' ? [...path, ...tail] : ['compose', path[1], key, ...tail],
          }
        }),
      )
    }
  }
  let links: readonly SignalLink[] | undefined
  function link(source: Scenario | ScenarioIR) {
    if ('game' in source) return compileGame(source.game, options)
    const base = expand(source)
    if (!source.wiring) return compileGame(base, options)
    const { id, bindings } = source.wiring
    const result = compileSignalsResult(signals(id, base, bindings), options)
    if (!result.ok) {
      const { error } = result
      const [where, group, index] = error.path
      if (where === 'game') {
        const origin =
          (group === 'entities' || group === 'systems') && typeof index === 'number'
            ? origins[group][index]
            : undefined
        const { origin: path, projectionError } = resolveOrigin(
          error.path.slice(1),
          origin?.path ?? ['compose'],
          origin?.project,
        )
        throw new EngineFault({
          ...error,
          path,
          ...(projectionError && { context: { ...error.context, projectionError } }),
        })
      }
      throw new EngineFault({ ...error, path: ['wiring', ...error.path] })
    }
    const wired = result.value
    const project = wired.sourcePath
    traceSource?.('entities', 0, ['wiring'], (path) => ['wiring', ...project(path)])
    links = wired.links
    return wired.game
  }
  const plan = link(doc)
  const inputs: GameInput[] = []
  function append({ at, ...input }: z.infer<typeof scheduled>, path: Path) {
    if (inputs.length >= 4096) throw new CompositionError(path, '입력은 4,096개까지 사용할 수 있습니다.')
    if (!plan.accepts(input.event, input.entity)) {
      const error = missingTarget(plan, input.event, input.entity, path)
      if (error) throw new EngineFault(error)
      throw new CompositionError([...path, 'event'], '연결되지 않은 입력 이벤트 ' + input.event)
    }
    checkValue(plan.fieldsFor(input.event), input.value, input.event, input.entity, path)
    const time = atPath([...path, 'at'], () => elapsedAt(at))
    inputs.push({ ...input, at: ticks(time) / 1e6 })
  }
  for (const [i, input] of doc.inputs.entries()) {
    const path = ['inputs', i]
    if ('from' in input) {
      for (const [j, row] of select(input.from, [...path, 'from']).entries()) {
        const origin = [...path, 'from', j]
        const { id: _id, ...values } = atPath(origin, () => orderRow.parse(row))
        append(values, origin)
      }
    } else append(input, path)
  }
  // Array.sort is stable. For the same tick, source order and row order win.
  inputs.sort((a, b) => a.at - b.at)
  const ir: ScenarioIR = freeze({
    kind: 'scenario',
    version: 1,
    clock: clock.ir,
    seed: doc.seed,
    game: plan.ir,
    inputs,
  })
  checkGameTree(ir)
  const bound = plan.withInputs({ seed: ir.seed, inputs: ir.inputs })
  if (!bound.ok) throw new EngineFault(bound.error)
  return Object.freeze({ ...bound.value, ir, clock, plan, elapsedAt, ...(links && { links }) })
}
