import { z } from 'zod'
import {
  causeReportSchema,
  signalKeySchema,
  telemetryOptionsSchema,
  telemetryReportSchema,
  timeline,
  defineWorld,
  replaySchema,
  seconds,
  type TelemetryOptions,
} from './core.js'
import { runFile } from './contracts.js'
import { fieldRef } from './field-address.js'
import { located, readSource, readOperand, type SourceDocument } from './input.js'
import { locationSpan, positionTable } from './locations.js'
import {
  advance,
  atOrTick,
  exactPlay,
  prepare,
  programSource,
  elapsed,
  type Playback,
} from './program.js'
import { ObservedFailure, unwrap, reject, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

const args = z
  .strictObject({
    ...exactPlay,
    ...telemetryOptionsSchema.shape,
    level: telemetryOptionsSchema.shape.level.unwrap().default('detail'),
    locations: z.boolean().describe('Include original file ranges for observed paths').optional(),
  })
  .omit({ trace: true })

// A saved world carries its own seed and authored inputs. A recording exported
// by the editor replaces (and already includes) all authored inputs.
async function prepared(
  env: Environment,
  play: Playback,
  doc: SourceDocument,
  telemetry: TelemetryOptions,
) {
  const value = doc.value
  if (!value || typeof value !== 'object' || !('terrain' in value)) {
    const data = await programSource(env, play, doc, undefined, telemetry)
    const run = prepare(data)
    return {
      run,
      diagnose: data.diagnose,
      check: (ref: ReturnType<typeof fieldRef>) => run.read(ref),
      playTo: (tick?: number) => advance(run, data.at, tick),
    }
  }
  for (const key of ['plugins', 'data', 'clock', 'seed'] as const) {
    if (play[key] !== undefined)
      reject('input.conflict', ['arguments', key], '월드에 포함된 선언과 시드를 사용하세요.')
  }
  const { simulation, seed } = doc.interpret(defineWorld)
  if (!simulation || simulation.enabled === false)
    reject('world.simulation', ['simulation'], '활성화된 게임이 없습니다.')
  const replay = play.replay ? await readOperand(env, play.replay, 'replay') : undefined
  const inputs = replay ? replay.interpret(replaySchema.parse) : (simulation.inputs ?? [])
  const project = doc.diagnoseWith((path) =>
    path[0] === 'inputs' ? ['simulation', ...path] : ['simulation', 'game', ...path],
  )
  const diagnose: typeof project = (error) =>
    error.path[0] === 'inputs' && replay ? replay.diagnose(error) : project(error)
  const at = play.at === undefined ? seconds(inputs.at(-1)?.at ?? 0) : elapsed(play.at)
  const run = located(diagnose, () => timeline({ ...simulation, inputs }, seed, { telemetry }))
  return {
    run,
    diagnose,
    check: (ref: ReturnType<typeof fieldRef>) => run.read(0, ref),
    playTo: (tick?: number) => (tick === undefined ? run.tryPlayTo(at) : run.tryPlayToTick(tick)),
  }
}

async function inspect(env: Environment, options: z.output<typeof args>, target?: string) {
  const { level, capacity, sampleEvery, locations, tick, ...play } = options
  const doc = await readSource(env, play)
  const { run, diagnose, check, playTo } = await prepared(env, play, doc, {
    level,
    capacity,
    sampleEvery,
  })
  try {
    const ref = target ? fieldRef(target) : undefined
    if (ref) located(diagnose, () => check(ref))
    const result = playTo(tick)
    const report = ref ? located(diagnose, () => unwrap(run.explainCause(ref))) : run.telemetry()
    const collect = () => {
      if (!locations) return report
      const table = positionTable(diagnose)
      for (const entry of report.entries) if (entry.path.length) table.add(entry.path)
      return { report, locations: table.entries() }
    }
    if (!result.ok) throw new ObservedFailure(result.error, collect(), diagnose(result.error))
    return collect()
  } finally {
    run.dispose()
  }
}

export const telemetryResources: Resource[] = [
  {
    kind: 'cause',
    aliases: ['causes'],
    summary: 'Observed causes of a specific state value',
    identifier: signalKeySchema,
    schemas: { 'cause-report': causeReportSchema },
    operations: [
      operation({
        ...runFile,
        verb: 'explain',
        id: 'required',
        positional: ['file'],
        args,
        conditions: [atOrTick],
        summary: 'Follow recorded reads, calculations and changes behind a current value',
        result: z.union([
          causeReportSchema,
          z.strictObject({ report: causeReportSchema, locations: z.array(locationSpan) }),
        ]),
        run: ({ env, command }, options) => inspect(env, options, command.resource.id),
      }),
    ],
  },
  {
    kind: 'telemetry',
    summary: 'Execution metrics and bounded observation history',
    schemas: { 'telemetry-report': telemetryReportSchema },
    operations: [
      operation({
        ...runFile,
        verb: 'inspect',
        positional: ['file'],
        args,
        conditions: [atOrTick],
        summary: 'Observe executed expressions, state transitions, failures and publication',
        result: z.union([
          telemetryReportSchema,
          z.strictObject({ report: telemetryReportSchema, locations: z.array(locationSpan) }),
        ]),
        run: ({ env }, options) => inspect(env, options),
      }),
    ],
  },
]
