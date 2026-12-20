import { z } from 'zod'
import {
  compareReplays,
  EngineFault,
  gameSchema,
  gameFeatures,
  sourceSchema,
  meterSchema,
  motionSchema,
  replayFrames,
  signalsSchema,
  signalSchema,
  rangeSchema,
  replaySchema,
  restoreGame,
  scenarioSchema,
  errorSchema,
  snapshotSchema,
  taskSchema,
  verifyReplay,
} from './core.js'
import { playheadSchema } from './core-animation.js'
import { controls, playheadRecipes, prepareHead } from './playhead-authoring.js'
import { markers } from './markers.js'
import { portUseSchema } from './core-signals.js'
import { inspectSession, resume } from './checkpoints.js'
import { comparisonInputs, readSource, readOperand, source } from './input.js'
import {
  advance,
  atOrTick,
  calendarReading,
  tick,
  timeline,
  author,
  elapsed,
  eventFields,
  gameInput,
  observe,
  play,
  prepare,
  program,
  programSource,
  simulate,
} from './program.js'
import { inputFile, ObservedFailure, reject, text, unwrap } from './protocol.js'
import { operation, type Resource } from './registry.js'

import { graph, readFile, runFile, state, passThrough, verification } from './contracts.js'
import { gamePartSchemas, gameRecipes } from './game-authoring.js'
import { memberResources } from './members.js'
import { numericResource } from './type-authoring.js'
import { structResources } from './struct-authoring.js'
import { collectionResources } from './collection-authoring.js'
import { queries } from './query-authoring.js'
import { relationResources } from './relation-authoring.js'
import { initialChanges } from './initial-changes.js'
import { portResource } from './ports.js'
import { wiringResource } from './wiring.js'
import { signalRecipes } from './signal-authoring.js'
import { signalObservations } from './signal-observation.js'
import { composeMotion, createMeter, createMotion, floor } from './physical-authoring.js'
import { pcmSchema, queryMeter } from './pcm.js'
import { intent, scenarioEdits } from './intents.js'
import { replayAuthoring } from './replay-authoring.js'
import { calendarClock } from './clock.js'
import { featureCalls } from './feature-calls.js'
import { cueResource, storyRecipes, storySchemas } from './scenario-authoring.js'

const execution = z.strictObject({
  seed: z.uint32(),
  time: z.string().optional(),
  tick: tick.optional(),
  clockError: errorSchema.optional(),
  state,
  graph,
  ...eventFields,
})

const links = z.array(
  z.strictObject({
    index: z.int().nonnegative(),
    rule: z.string(),
    source: z.string(),
    sources: z.array(z.string()).min(2).optional(),
    target: z.string(),
    output: rangeSchema,
  }),
)
function executionResult(kind: keyof typeof executables) {
  if (kind === 'scenario') {
    const result = execution.extend({
      kind: z.literal('scenario'),
      inputs: replaySchema,
      links: links.optional(),
    })
    return z.union([
      result.omit({ clockError: true }).extend({ time: z.string() }),
      result.omit({ time: true }).extend({ tick, clockError: errorSchema }),
    ])
  }
  if (kind === 'signals') return execution.extend({ kind: z.literal('signals'), links })
  return execution.extend({ kind: z.literal(kind === 'motion' ? 'verticalBody' : kind) })
}
const executables = {
  game: {
    aliases: ['games'],
    summary: 'A game declaration or composition',
    input: gameInput,
    schemas: gamePartSchemas,
    recipes: gameRecipes,
  },
  scenario: {
    aliases: ['scenarios'],
    summary: 'A game with clock, seed and scheduled inputs',
    input: author,
    schemas: storySchemas,
    recipes: [...storyRecipes, ...scenarioEdits],
  },
  meter: {
    aliases: ['meters', 'audio-meter'],
    summary: 'An audio envelope receiver driven by timestamped input',
    input: source,
    schemas: { meter: meterSchema, pcm: pcmSchema, cadence: meterSchema.shape.clock },
    recipes: [createMeter, queryMeter],
  },
  motion: {
    aliases: ['motions', 'vertical-body'],
    summary: 'A fixed-step vertical body with gravity and an optional floor',
    input: source,
    schemas: {
      motion: motionSchema,
      inlet: signalsSchema.shape.bindings.element.shape.target,
      range: rangeSchema,
    },
    recipes: [createMotion, composeMotion],
  },
  playhead: {
    aliases: ['playheads'],
    summary: 'Independent animation clock controlled by game triggers',
    input: source,
    schemas: { playhead: playheadSchema },
    recipes: playheadRecipes,
  },
  signals: {
    aliases: ['signal'],
    summary: 'Typed links between components on explicit clocks',
    input: source,
    schemas: {
      signals: signalsSchema,
      signal: signalSchema,
      'signal-binding': signalsSchema.shape.bindings.element,
    },
    recipes: [...signalRecipes, ...signalObservations],
  },
}
const entity = gameSchema.shape.entities.element
const featureCall = sourceSchema.shape.compose.element.options[0]
function compilation(kind: keyof typeof executables) {
  switch (kind) {
    case 'scenario':
      return { emit: z.enum(['scenario', 'game']), result: z.union([scenarioSchema, gameSchema]) }
    case 'meter':
      return {
        emit: z.enum(['game', 'entity', 'amplitude', 'feature']),
        result: z.union([
          gameSchema,
          entity,
          signalSchema,
          featureCall.extend({
            use: z.literal('audioMeter'),
            options: meterSchema.omit({ kind: true, version: true }),
          }),
        ]),
      }
    case 'playhead':
      return {
        emit: z.enum(['game', 'entity', 'time', 'playing', 'position', 'feature']),
        result: z.union([
          gameSchema,
          entity,
          signalSchema,
          portUseSchema.shape.ref,
          featureCall.extend({
            use: z.literal('playhead'),
            options: playheadSchema.omit({ kind: true, version: true }),
          }),
        ]),
      }
    case 'motion':
      return {
        emit: z.enum(['game', 'entity', 'gravity', 'floor', 'grounded', 'feature']),
        result: z.union([
          gameSchema,
          entity,
          signalSchema,
          signalsSchema.shape.bindings.element.shape.target,
          featureCall.extend({
            use: z.literal('verticalBody'),
            options: motionSchema.omit({ kind: true, version: true }),
          }),
        ]),
      }
    default:
      return { result: gameSchema }
  }
}
function executable(kind: keyof typeof executables): Resource {
  const output = compilation(kind)
  const { aliases, summary, schemas, recipes, input: inputs } = executables[kind]
  const playback =
    kind === 'scenario'
      ? { ...author, ...timeline, trace: play.trace }
      : {
          ...inputs,
          ...timeline,
          trace: play.trace,
          seed: play.seed,
          clock: play.clock,
          replay: play.replay,
        }
  return {
    kind,
    aliases,
    summary,
    ...(kind === 'motion' || kind === 'meter' || kind === 'playhead'
      ? { identifier: entity.shape.id }
      : {}),
    schemas,
    operations: [
      ...recipes,
      operation({
        ...readFile,
        verb: 'validate',
        summary: 'Check schema, references and compilation',
        args: z.strictObject({ ...inputs, passThrough }),
        result: z.union([
          z.strictObject({
            valid: z.literal(true),
            kind: z.literal(kind),
            entities: z.int(),
            systems: z.int(),
            ...(kind === 'signals' && { links: z.int() }),
            ...(kind === 'scenario' && { links: z.int().optional() }),
          }),
          z.record(z.string(), z.json()),
        ]),
        async run({ env }, args) {
          const data = await program(env, args, kind)
          const { plan, doc } = data
          if (args.passThrough) return doc
          return {
            valid: true,
            kind,
            entities: plan.ir.entities.length,
            systems: plan.ir.systems.length,
            ...('links' in data && data.links && { links: data.links.length }),
          }
        },
      }),
      operation({
        ...readFile,
        verb: 'compile',
        summary: 'Produce self-contained, replayable IR',
        args: z.strictObject({
          ...inputs,
          passThrough,
          ...(output.emit && { emit: output.emit.optional() }),
        }),
        result: output.result,
        async run({ env }, args) {
          // Controls may refer to peers supplied by the enclosing game.
          // Export the checked part without requiring that host to exist yet.
          if (kind === 'playhead' && args.emit && args.emit !== 'game') {
            const head = await prepareHead(env, args)
            if (args.emit === 'feature') {
              const { kind: _kind, version: _version, ...options } = head.ir
              return gameFeatures.use('playhead', options)
            }
            if (
              args.emit === 'time' ||
              args.emit === 'playing' ||
              args.emit === 'position' ||
              args.emit === 'entity'
            )
              return head[args.emit]
          }
          const data = await program(env, args, kind)
          if (data.kind === 'meter' || data.kind === 'motion') {
            if (args.emit === 'entity') return data.part.entity
            if (args.emit === 'feature') {
              if (data.ir.kind === 'meter') {
                const { kind: _, version: __, ...options } = data.ir
                return gameFeatures.use('audioMeter', options)
              }
              const { kind: _, version: __, ...options } = data.ir
              return gameFeatures.use('verticalBody', options)
            }
            if (args.emit === 'amplitude' && 'amplitude' in data.part) return data.part.amplitude
            if ('gravity' in data.part) {
              if (args.emit === 'gravity') return data.part.gravity
              if (args.emit === 'floor' || args.emit === 'grounded') {
                const port = data.part[args.emit]
                if (!port)
                  reject(
                    'port.missing',
                    ['arguments', 'emit'],
                    '지면이 있는 수직 운동에서 사용할 수 있는 포트입니다.',
                    { id: data.part.ir.id, port: args.emit },
                  )
                return port
              }
            }
          }
          return data.kind === 'scenario' && args.emit !== 'game' ? data.ir : data.plan.ir
        },
      }),
      operation({
        ...readFile,
        verb: 'explain',
        summary: 'Show the compiler dependency graph and execution order',
        args: z.strictObject(inputs),
        result:
          kind === 'signals'
            ? z.strictObject({ links, graph })
            : kind === 'scenario'
              ? graph.extend({ links: links.optional() })
              : graph,
        async run({ env }, args) {
          const data = await program(env, args, kind)
          if (data.kind === 'signals') return { links: data.links, graph: data.plan.graph }
          return data.kind === 'scenario' && data.links
            ? { ...data.plan.graph, links: data.links }
            : data.plan.graph
        },
      }),
      ...(['simulate', 'replay'] as const).map((verb) =>
        operation({
          ...runFile,
          verb,
          summary:
            verb === 'simulate'
              ? 'Run in a private headless simulation'
              : 'Run recorded inputs through the engine',
          args: z.strictObject(
            verb === 'replay' && kind !== 'scenario'
              ? { ...playback, replay: play.replay.unwrap() }
              : playback,
          ),
          conditions: [atOrTick],
          result: executionResult(kind),
          async run({ env }, args) {
            const data = await program(env, args, kind)
            return simulate(data, args, (run) => ({
              kind: data.kind === 'motion' ? data.ir.kind : data.kind,
              seed: data.seed,
              graph: data.plan.graph,
              ...('links' in data && data.links && { links: data.links }),
              state: run.inspect(),
              ...(data.kind === 'scenario' && { inputs: data.inputs }),
              ...(data.clock && calendarReading(data.clock, run)),
            }))
          },
        }),
      ),
    ],
  }
}

const replay: Resource = {
  kind: 'replay',
  aliases: ['replays'],
  summary: 'A recording of ordered game inputs',
  operations: [
    ...replayAuthoring,
    operation({
      ...runFile,
      verb: 'verify',
      summary: 'Compare two independent replays, optionally against another source',
      args: z.strictObject({
        ...author,
        replay: play.replay,
        at: play.at,
        seed: play.seed,
        clock: play.clock,
        against: inputFile('Second game or scenario (- for stdin)').optional(),
        againstPlugins: inputFile(
          'Separate package selection for the comparison file (- for stdin)',
        ).optional(),
        step: text.optional(),
      }),
      result: verification,
      async run({ env }, args) {
        if (args.againstPlugins && !args.against)
          reject('input.conflict', ['arguments', 'againstPlugins'], '비교할 선언을 함께 지정하세요.')
        const shared = args.against ? comparisonInputs(env) : env
        const left = await program(shared, args)
        const spec = {
          through: left.at,
          seed: left.seed,
          inputs: left.inputs,
          step: args.step ? elapsed(args.step) : undefined,
        }
        function frames(data: typeof left) {
          return replayFrames(data.plan.ir, { ...spec, seed: data.seed, inputs: data.inputs })
        }
        const result = args.against
          ? compareReplays(
              frames(left),
              frames(
                await programSource(
                  shared,
                  {
                    ...args,
                    file: args.against,
                    plugins: args.againstPlugins,
                    stdin: false,
                    inputFormat: undefined,
                  },
                  await readOperand(shared, args.against, 'against'),
                ),
              ),
            )
          : verifyReplay(left.plan.ir, spec)
        if (!result.ok) throw new EngineFault(result.error)
        return result.value
      },
    }),
  ],
}

const snapshot: Resource = {
  kind: 'snapshot',
  aliases: ['snapshots'],
  summary: 'A detached engine checkpoint',
  operations: [
    operation({
      ...runFile,
      verb: 'validate',
      summary: 'Verify the engine can restore the game, owners and suspended work',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([snapshotSchema, z.strictObject({ valid: z.literal(true), state })]),
      async run({ env }, args) {
        const run = (await readSource(env, args)).interpret((value) => restoreGame(value))
        try {
          return args.passThrough ? run.snapshot() : { valid: true, state: run.inspect() }
        } finally {
          run.dispose()
        }
      },
    }),
    operation({
      ...runFile,
      verb: 'export',
      session: 'required',
      summary: 'Export an engine checkpoint from a saved session',
      args: z.strictObject({ passThrough }),
      result: snapshotSchema,
      run: ({ env, command }) => inspectSession(env, command.context.session!, (run) => run.snapshot()),
    }),
    operation({
      ...runFile,
      verb: 'create',
      summary: 'Save a private simulation including timers and effects',
      args: z.strictObject({
        ...author,
        replay: play.replay,
        ...timeline,
        seed: play.seed,
        clock: play.clock,
        passThrough,
      }),
      conditions: [atOrTick],
      result: snapshotSchema,
      async run({ env }, args) {
        const data = await program(env, args)
        const events = observe(false, undefined, data.diagnose)
        const run = prepare(data, events.observers)
        try {
          const result = advance(run, data.at, args.tick)
          if (!result.ok)
            throw new ObservedFailure(
              result.error,
              {
                state: run.inspect(),
                ...(args.tick !== undefined && { tick: run.tick }),
                replayCursor: run.replayCursor,
                ...events.report(),
              },
              data.diagnose(result.error),
            )
          return unwrap(run.trySnapshot())
        } finally {
          run.dispose()
        }
      },
    }),
    operation({
      ...runFile,
      verb: 'inspect',
      summary: 'Restore a snapshot and optionally advance it to a later time',
      args: z.strictObject({ ...source, ...timeline, trace: play.trace }),
      conditions: [atOrTick],
      result: z.strictObject({
        kind: z.literal('snapshot'),
        tick: tick.optional(),
        state,
        ...eventFields,
      }),
      async run({ env }, args) {
        const input = await readSource(env, args)
        return { kind: 'snapshot', ...resume(input.value, args, input.diagnose) }
      },
    }),
  ],
}
const task: Resource = {
  kind: 'task',
  aliases: ['tasks'],
  summary: 'Engine execution policies',
  schemas: { task: taskSchema },
  operations: [
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check a task policy without executing a host action',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([
        taskSchema,
        z.strictObject({ valid: z.literal(true), id: text, policies: z.int() }),
      ]),
      async run({ env }, args) {
        const spec = (await readSource(env, args)).interpret(taskSchema.parse)
        return args.passThrough ? spec : { valid: true, id: spec.id, policies: spec.policies.length }
      },
    }),
  ],
}

export const declarations = [
  task,
  intent,
  executable('game'),
  executable('scenario'),
  executable('signals'),
  executable('meter'),
  executable('motion'),
  executable('playhead'),
  controls,
  markers,
  floor,
  ...memberResources,
  numericResource,
  ...structResources,
  ...collectionResources,
  queries,
  ...relationResources,
  initialChanges,
  portResource,
  wiringResource,
  calendarClock,
  cueResource,
  featureCalls,
  replay,
  snapshot,
]
