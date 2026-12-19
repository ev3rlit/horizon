import { z } from 'zod'
import {
  asIssue,
  compileClock,
  compileGame,
  compileDomain,
  compileScenario,
  duration,
  errorSchema,
  featuresFor,
  game,
  gameFeatures,
  gameSchema,
  instant,
  openCatalogs,
  replaySchema,
  seconds,
  type Decision,
  type EffectChange,
  type EngineIssue,
  type SourcePath,
  type Output,
  type Trace,
  type Simulation,
  type SimulationOptions,
} from './core.js'
import { readDocument, readAuxiliary, source } from './input.js'
import { ObservedFailure, reject, text, type Environment } from './protocol.js'

export const author = {
  ...source,
  data: text.describe('Catalog bundle for a scenario').optional(),
}
export const play = {
  ...author,
  replay: text.describe('Replay input file').optional(),
  at: text.describe('Elapsed seconds, Go duration or RFC3339 with a clock').optional(),
  clock: text.describe('Clock declaration file').optional(),
  seed: z.uint32().optional(),
  trace: z.boolean().describe('Include changes, effects and decisions').optional(),
}
export type Playback = z.infer<z.ZodObject<typeof play>>
type Clock = ReturnType<typeof compileClock>

export function elapsed(value: string, clock?: Clock, path: SourcePath = ['arguments', 'at']) {
  try {
    if (/^\d{4}-/.test(value)) {
      if (!clock) throw new Error('달력 시각에는 시계가 필요합니다.')
      return clock.elapsedAt(instant(value))
    }
    return value.trim() && Number.isFinite(Number(value)) ? seconds(Number(value)) : duration(value)
  } catch (error) {
    reject(
      'time.invalid',
      path,
      '유효한 시각을 지정하세요.',
      { value },
      asIssue(error, 'validation', 'duration.invalid'),
    )
  }
}

export async function scenarioSources(env: Environment, file?: string) {
  const data = file ? openCatalogs(await readAuxiliary(env, file, 'data')) : undefined
  return { data, features: data ? featuresFor(data) : gameFeatures }
}
export async function program(env: Environment, args: Playback, kind?: 'game' | 'scenario' | 'domain') {
  const doc = await readDocument(env, args)
  const isScenario = !!doc && typeof doc === 'object' && 'kind' in doc && doc.kind === 'scenario'
  const isDomain = !!doc && typeof doc === 'object' && 'kind' in doc && doc.kind === 'domain'
  if (kind && kind !== (isScenario ? 'scenario' : isDomain ? 'domain' : 'game'))
    reject('input.kind', ['kind'], '명령에 맞는 선언을 지정하세요.', { expected: kind })
  if (isScenario) {
    for (const key of ['clock', 'replay', 'seed'] as const)
      if (args[key] !== undefined)
        reject('input.conflict', ['arguments', key], '시나리오에 포함된 시계, 입력과 시드를 사용하세요.')
    const { ir, plan, clock } = compileScenario(doc, await scenarioSources(env, args.data))
    const at = args.at === undefined ? seconds(ir.inputs.at(-1)?.at ?? 0) : elapsed(args.at, clock)
    return { kind: 'scenario' as const, doc, ir, plan, inputs: ir.inputs, clock, seed: ir.seed, at }
  }
  if (args.data)
    reject('input.conflict', ['arguments', 'data'], '시나리오에만 데이터 번들을 지정할 수 있습니다.')
  const inputs = args.replay ? replaySchema.parse(await readAuxiliary(env, args.replay, 'replay')) : []
  const clock = args.clock ? compileClock(await readAuxiliary(env, args.clock, 'clock')) : undefined
  const at = args.at === undefined ? seconds(inputs.at(-1)?.at ?? 0) : elapsed(args.at, clock)
  if (isDomain) {
    const domain = compileDomain(doc)
    return {
      kind: 'domain' as const,
      domain,
      doc,
      ir: domain.ir,
      plan: domain.game,
      inputs,
      clock,
      seed: args.seed ?? 0,
      at,
    }
  }
  const plan = compileGame(
    doc && typeof doc === 'object' && 'compose' in doc ? game(gameFeatures.expand(doc)) : doc,
  )
  return { kind: 'game' as const, doc, ir: plan.ir, plan, inputs, clock, seed: args.seed ?? 0, at }
}

export function observe(trace = false, entity?: string) {
  const outputs: Output[] = [],
    diagnostics: EngineIssue[] = [],
    effects: EffectChange[] = [],
    changes: Trace[] = [],
    decisions: Decision[] = []
  let omitted = 0
  function add<T>(list: T[], value: T) {
    if (list.length < 4096) list.push(value)
    else omitted++
  }
  const matches = (target: string) => !entity || target.startsWith(entity + '.')
  const observers: SimulationOptions = {
    onEmit: (event) => {
      if (!entity || event.entity === entity) add(outputs, event)
    },
    onError: (error) => add(diagnostics, error),
    ...(trace && {
      onEffect: (event) => {
        if (matches(event.target)) add(effects, event)
      },
      onChange: (event) => {
        if (matches(event.target)) add(changes, event)
      },
      onDecision: (event) => add(decisions, event),
    }),
  }
  return {
    observers,
    report: () => ({ outputs, diagnostics, omitted, ...(trace && { changes, effects, decisions }) }),
  }
}

export function simulate<T>(
  data: Awaited<ReturnType<typeof program>>,
  trace: boolean | undefined,
  project: (sim: Simulation) => T,
  id?: string,
) {
  const { plan, inputs, seed, at } = data
  const events = observe(trace, id)
  const run = plan.prepare({ seed, inputs, ...events.observers })
  try {
    const result = run.tryAdvanceTo(at)
    if (!result.ok) {
      // The inspection itself can fail (for example a user formula at the
      // stopped frame). The first error still belongs to the simulation.
      let partial
      try {
        partial = project(run)
      } catch (error) {
        partial = {
          state: run.inspect(),
          observationError: asIssue(error, 'runtime', 'observation.read'),
        }
      }
      throw new ObservedFailure(result.error, { ...partial, ...events.report() })
    }
    return { ...project(run), ...events.report() }
  } finally {
    run.dispose()
  }
}

export const eventFields = {
  outputs: z.array(
    z.strictObject({
      time: z.number(),
      rule: z.string(),
      entity: z.string(),
      name: z.string(),
      value: z.number(),
    }),
  ),
  diagnostics: z.array(errorSchema),
  omitted: z.int().nonnegative(),
  changes: z.array(z.json()).optional(),
  effects: z.array(z.json()).optional(),
  decisions: z.array(z.json()).optional(),
}
export const entityId = gameSchema.shape.entities.element.shape.id
export const entityResult = z.strictObject({
  kind: z.literal('entity'),
  id: entityId,
  spec: gameSchema.shape.entities.element,
  status: z.strictObject({
    time: z.number(),
    values: z.record(z.string(), z.number()),
    causes: z.record(z.string(), z.string()),
    boosts: z.array(z.json()),
  }),
  ...eventFields,
})

export function inspectEntity(run: Simulation, id: string) {
  const spec = run.ir.entities.find((entity) => entity.id === id)
  if (!spec) reject('entity.missing', ['resource', 'id'], '게임에 이 엔티티가 없습니다.', { id })
  const state = run.inspect()
  function fields<T>(values: Record<string, T>) {
    return Object.fromEntries(spec!.components.map((c) => [c.id, values[id + '.' + c.id]]))
  }
  return {
    kind: 'entity',
    id,
    spec,
    status: {
      time: state.time,
      values: fields(state.values),
      causes: fields(state.causes),
      boosts: state.boosts.filter((b) => b.target.startsWith(id + '.')),
    },
  }
}
