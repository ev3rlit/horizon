import { z } from 'zod'
import { declaredEntity, storedValues } from './linked-entity.js'
import {
  asIssue,
  issue,
  snapshotSchema,
  compileClock,
  compileGame,
  compileDomain,
  compileMeterResult,
  compileMotionResult,
  motionSource,
  game,
  compileScenario,
  compileSignalsResult,
  duration,
  errorSchema,
  featuresFor,
  expandGame,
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
  type TelemetryOptions,
} from './core.js'
import { activeBoost } from './contracts.js'
import { compilePlayheadResult } from './core-animation.js'
import { readSource, readOperand, source, located, type Diagnose } from './input.js'
import { linkedPlugins, pluginFile } from './packages.js'
import { locationSchema } from './locations.js'
import {
  errorHandling,
  inputFile,
  LocatedFailure,
  ObservedFailure,
  reject,
  text,
  unwrap,
  type Environment,
} from './protocol.js'

export const gameInput = { ...source, plugins: pluginFile }
export const author = {
  ...gameInput,
  data: inputFile('Catalog bundle for a scenario (- for stdin)').optional(),
}
export const play = {
  ...author,
  replay: inputFile('Replay input file (- for stdin)').optional(),
  at: text.describe('Elapsed seconds, Go duration or RFC3339 with a clock').optional(),
  clock: inputFile('Clock declaration file (- for stdin)').optional(),
  seed: z.uint32().optional(),
  trace: z.boolean().describe('Include changes, effects and decisions').optional(),
}
export const tick = snapshotSchema.shape.tick.describe(
  'Absolute simulation tick in integer microseconds',
)
export const atOrTick = { when: 'tick', then: { exclude: ['at'] } }
export const timeline = { at: play.at, tick: tick.optional() }
export const exactPlay = { ...play, ...timeline }
export type Playback = z.infer<z.ZodObject<typeof exactPlay>>
export type PlaybackTime = Pick<Playback, 'at' | 'tick' | 'trace'>
type Clock = ReturnType<typeof compileClock>

// An elapsed calendar duration has a smaller domain than the ECS clock.
// Keep the simulation result usable if the optional projection is out of range.
export function calendarReading(clock: Clock, run: Simulation) {
  let elapsed
  try {
    elapsed = seconds(run.time)
  } catch (error) {
    if (!(error instanceof z.ZodError)) throw error
    return {
      clockError: issue('clock.range', {
        kind: 'failure',
        phase: 'runtime',
        path: ['tick'],
        context: { tick: run.tick },
        cause: asIssue(error, 'validation', 'time.invalid'),
        message: '현재 틱을 코어의 달력 시간으로 변환할 수 없습니다.',
      }),
    }
  }
  return { time: clock.timeAt(elapsed).toJSON() }
}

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

export async function scenarioSources(env: Environment, args: Pick<Playback, 'data' | 'plugins'>) {
  const data = args.data
    ? (await readOperand(env, args.data, 'data')).interpret(openCatalogs)
    : undefined
  const linked = args.plugins ? await linkedPlugins(env, args.plugins) : undefined
  return { data, features: linked?.features ?? (data ? featuresFor(data) : gameFeatures) }
}
type ProgramKind = 'game' | 'scenario' | 'domain' | 'signals' | 'meter' | 'motion' | 'playhead'
export async function program(env: Environment, args: Playback, kind?: ProgramKind) {
  return programSource(env, args, await readSource(env, args), kind)
}

export async function programSource(
  env: Environment,
  args: Playback,
  main: Awaited<ReturnType<typeof readSource>>,
  kind?: ProgramKind,
  telemetry?: TelemetryOptions,
) {
  const doc = main.value
  const tag = doc && typeof doc === 'object' && 'kind' in doc ? doc.kind : undefined
  const actual =
    tag === 'verticalBody'
      ? 'motion'
      : tag === 'scenario' ||
          tag === 'domain' ||
          tag === 'signals' ||
          tag === 'meter' ||
          tag === 'playhead'
        ? tag
        : 'game'
  if (kind && kind !== actual)
    reject('input.kind', ['kind'], '명령에 맞는 선언을 지정하세요.', { expected: kind })
  if (args.plugins && !(doc && typeof doc === 'object' && 'compose' in doc))
    reject(
      'input.conflict',
      ['arguments', 'plugins'],
      '플러그인 선택에는 compose가 있는 선언이 필요합니다.',
    )
  if (actual === 'scenario') {
    for (const key of ['clock', 'replay', 'seed'] as const)
      if (args[key] !== undefined)
        reject('input.conflict', ['arguments', key], '시나리오에 포함된 시계, 입력과 시드를 사용하세요.')
    const sources = await scenarioSources(env, args)
    const { ir, plan, clock, links } = main.interpret((value) =>
      compileScenario(value, { ...sources, traceSource: main.trace, telemetry }),
    )
    const at = args.at === undefined ? seconds(ir.inputs.at(-1)?.at ?? 0) : elapsed(args.at, clock)
    return {
      kind: 'scenario' as const,
      doc,
      ir,
      plan,
      inputs: ir.inputs,
      links,
      clock,
      seed: ir.seed,
      at,
      diagnose: main.diagnose,
    }
  }
  if (args.data)
    reject('input.conflict', ['arguments', 'data'], '시나리오에만 데이터 번들을 지정할 수 있습니다.')
  const replay = args.replay ? await readOperand(env, args.replay, 'replay') : undefined
  const inputs = replay ? replay.interpret(replaySchema.parse) : []
  const clock = args.clock
    ? (await readOperand(env, args.clock, 'clock')).interpret(compileClock)
    : undefined
  // Every lowered game shares this boundary. The replay owns input errors,
  // while each compiler projects its own generated entity and rule paths.
  const projectSource =
    (original: Diagnose): Diagnose =>
    (error) =>
      error.path[0] === 'inputs' && replay ? replay.diagnose(error) : original(error)
  const diagnose = projectSource(main.diagnose)
  const at = args.at === undefined ? seconds(inputs.at(-1)?.at ?? 0) : elapsed(args.at, clock)
  if (actual === 'meter' || actual === 'motion') {
    const part = main.interpret((raw) =>
      actual === 'meter' ? unwrap(compileMeterResult(raw)) : unwrap(compileMotionResult(raw)),
    )
    // The reviewer uses the same trace to project integration failures
    // back to height or velocity. Replay cues live in another source.
    if (actual === 'motion') main.trace('entities', 0, ['id'], motionSource)
    const project = actual === 'motion' ? diagnose : projectSource(() => [])
    const plan = located(project, () => compileGame(game(part.entity), { telemetry }))
    return {
      kind: actual,
      doc,
      part,
      ir: part.ir,
      plan,
      inputs,
      clock,
      seed: args.seed ?? 0,
      at,
      diagnose: project,
    } as const
  }
  if (actual === 'playhead') {
    const part = main.interpret((raw) => unwrap(compilePlayheadResult(raw)))
    const project = projectSource(main.diagnoseWith(part.sourcePath))
    const plan = located(project, () => compileGame(game(part.entity), { telemetry }))
    return {
      kind: actual,
      doc,
      part,
      ir: part.ir,
      plan,
      inputs,
      clock,
      seed: args.seed ?? 0,
      at,
      diagnose: project,
    } as const
  }
  if (actual === 'signals') {
    const wiring = main.interpret((value) => unwrap(compileSignalsResult(value, { telemetry })))
    // The lowering adds a controller and shifts ordinary entity paths. A
    // replay input remains in its own document, not in the generated game.
    const project = projectSource(main.diagnoseWith(wiring.sourcePath))
    return {
      kind: 'signals' as const,
      doc,
      ir: wiring.ir,
      plan: wiring.game,
      links: wiring.links,
      diagnose: project,
      inputs,
      clock,
      seed: args.seed ?? 0,
      at,
    }
  }
  if (actual === 'domain') {
    const domain = main.interpret((value) => compileDomain(value, { telemetry }))
    return {
      kind: 'domain' as const,
      domain,
      diagnose,
      doc,
      ir: domain.ir,
      plan: domain.game,
      inputs,
      clock,
      seed: args.seed ?? 0,
      at,
    }
  }
  const { features } = await scenarioSources(env, args)
  const plan = main.interpret((value) =>
    compileGame(
      value && typeof value === 'object' && 'compose' in value
        ? expandGame(features, value, main.trace)
        : value,
      { telemetry },
    ),
  )
  return {
    kind: 'game' as const,
    doc,
    ir: plan.ir,
    plan,
    inputs,
    clock,
    seed: args.seed ?? 0,
    at,
    diagnose,
  }
}

export type Program = Awaited<ReturnType<typeof program>>
export function prepare({ plan, inputs, seed, diagnose }: Program, observers?: SimulationOptions) {
  return located(diagnose, () => unwrap(plan.tryPrepare({ seed, inputs, ...observers })))
}

export const observationLimit = 4096

export function observe(trace = false, entity?: string, diagnose?: Diagnose) {
  const outputs: Output[] = [],
    diagnostics: EngineIssue[] = [],
    handling: z.output<typeof errorHandling>[] = [],
    effects: EffectChange[] = [],
    changes: Trace[] = [],
    decisions: Decision[] = []
  let omitted = 0
  function add<T>(list: T[], value: T) {
    if (list.length < observationLimit) {
      list.push(value)
      return true
    }
    omitted++
    return false
  }
  const matches = (target: string) => !entity || target.startsWith(entity + '.')
  const observers: SimulationOptions = {
    onEmit: (event) => {
      if (!entity || event.entity === entity) add(outputs, event)
    },
    onError: (error, outcome) => {
      if (add(diagnostics, error) && outcome) handling.push(outcome)
    },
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
    report: () => ({
      outputs,
      diagnostics,
      ...(handling.length > 0 &&
        handling.length === diagnostics.length && { diagnosticHandling: handling }),
      omitted,
      ...(diagnose &&
        diagnostics.length > 0 && { diagnosticLocations: diagnostics.map((error) => diagnose(error)) }),
      ...(trace && { changes, effects, decisions }),
    }),
  }
}

/** Preserve the legacy response shape for requests made in seconds. */
export function withTick<T extends object>(value: T, tick?: number) {
  return tick === undefined ? value : { ...value, tick }
}

export function advance(run: Simulation, at: number, tick?: number) {
  return tick === undefined ? run.tryAdvanceTo(at) : run.tryAdvanceToTick(tick)
}

export function simulate<T>(
  data: Program,
  { trace, tick }: Playback,
  project: (sim: Simulation) => T,
  id?: string,
) {
  const { at, diagnose } = data
  const events = observe(trace, id, diagnose)
  return projectRun(prepare(data, events.observers), { at, tick }, events, () => project, diagnose)
}

/** Both new and restored simulations are private. Return a bounded projection
 * of the interrupted state even when the engine stopped between peers. */
export function projectRun<T>(
  run: Simulation,
  { at, tick }: { at?: number; tick?: number },
  events: ReturnType<typeof observe>,
  bind: (ir: Simulation['ir']) => (sim: Simulation) => T,
  diagnose?: Diagnose,
) {
  try {
    // Bind before advancing, including after restoration. Invalid readers
    // must not dispatch inputs and must still release their private run.
    const project = bind(run.ir)
    const result =
      at === undefined && tick === undefined ? undefined : advance(run, at ?? run.time, tick)
    const position = tick === undefined ? {} : { tick: run.tick }
    if (result && !result.ok) {
      // The inspection itself can fail (for example a user formula at the
      // stopped frame). The first error still belongs to the simulation.
      let partial
      try {
        partial = project(run)
      } catch (error) {
        partial = {
          state: run.inspect(),
          observationError: asIssue(error, 'runtime', 'observation.read'),
          ...(error instanceof LocatedFailure &&
            error.locations && { observationLocations: error.locations }),
        }
      }
      throw new ObservedFailure(
        result.error,
        { ...partial, ...position, ...events.report(), replayCursor: run.replayCursor },
        diagnose?.(result.error),
      )
    }
    return { ...project(run), ...position, ...events.report() }
  } finally {
    run.dispose()
  }
}

export function completeOutputs(report: { outputs: Output[]; omitted: number }) {
  // The array travels alone in a pipe. A downstream timeline cannot
  // detect an incomplete observation from the values themselves.
  if (report.omitted)
    throw new ObservedFailure(
      issue('output.incomplete', {
        phase: 'runtime',
        kind: 'rejection',
        path: ['outputs'],
        message: '관찰 한도를 초과했습니다. 시각 범위를 줄이거나 엔티티를 지정하세요.',
        context: { limit: observationLimit, omitted: report.omitted },
      }),
      report,
    )
  return report.outputs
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
  diagnosticHandling: z.array(errorHandling).optional(),
  diagnosticLocations: z.array(z.array(locationSchema)).optional(),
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
    values: z.record(z.string(), z.json()),
    causes: z.record(z.string(), z.string()),
    boosts: z.array(activeBoost),
  }),
  ...eventFields,
})

export function requireEntity(ir: Simulation['ir'], id: string) {
  const spec = ir.entities.find((entity) => entity.id === id)
  if (!spec) reject('entity.missing', ['resource', 'id'], '게임에 이 엔티티가 없습니다.', { id })
  return spec
}

export function inspectEntity(run: Simulation, id: string) {
  const spec = declaredEntity(run.ir, requireEntity(run.ir, id))
  const state = run.inspect()
  // IDs cannot contain a dot. Keep the complete component-relative field path
  // from the same committed inspection, without manufacturing values for tags.
  const prefix = id + '.'
  function fields<T>(values: Record<string, T>) {
    return Object.fromEntries(
      Object.entries(values)
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, value]) => [key.slice(prefix.length), value]),
    )
  }
  return {
    kind: 'entity',
    id,
    spec,
    status: {
      time: state.time,
      values: { ...fields(state.values), ...storedValues(run, spec) },
      causes: fields(state.causes),
      boosts: state.boosts.filter((b) => b.target.startsWith(id + '.')),
    },
  }
}
