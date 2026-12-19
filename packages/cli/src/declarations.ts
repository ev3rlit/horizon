import { z } from 'zod'
import {
  compareReplays,
  EngineFault,
  gameSchema,
  replayFrames,
  replaySchema,
  restoreGame,
  scenarioSchema,
  seconds,
  snapshotSchema,
  taskSchema,
  verifyReplay,
} from './core.js'
import { inspectSession, resume } from './checkpoints.js'
import { readSource, readOperand, source } from './input.js'
import {
  author,
  elapsed,
  entityId,
  eventFields,
  gameInput,
  observe,
  play,
  prepare,
  program,
  programSource,
  simulate,
} from './program.js'
import {
  bindEnvironment,
  inputFile,
  ObservedFailure,
  reject,
  text,
  unwrap,
  type Environment,
} from './protocol.js'
import { operation, type Resource } from './registry.js'

import { graph, readFile, runFile, state, passThrough, verification } from './contracts.js'
import { composeGameOperation } from './recipes.js'
import { intent, scenarioEdits } from './intents.js'

/** Compare independently linked games against the same bytes, including
 * a shared replay, clock or catalog. The cache never spans requests. */
function comparisonInputs(host: Environment): Environment {
  const env = bindEnvironment(host)
  const files = new Map<string, Promise<string>>()
  let input: Promise<string> | undefined
  const stdin = env.stdin
  return {
    ...env,
    stdin: stdin ? () => (input ??= stdin()) : undefined,
    read(file) {
      const pending = files.get(file) ?? env.read(file)
      files.set(file, pending)
      return pending
    },
  }
}

const execution = z.strictObject({
  kind: z.enum(['game', 'scenario']),
  seed: z.uint32(),
  time: z.string().optional(),
  inputs: replaySchema.optional(),
  state,
  graph,
  ...eventFields,
})

function executable(kind: 'game' | 'scenario'): Resource {
  const inputs = kind === 'scenario' ? author : gameInput
  const playback =
    kind === 'scenario'
      ? { ...author, at: play.at, trace: play.trace }
      : {
          ...gameInput,
          at: play.at,
          trace: play.trace,
          seed: play.seed,
          clock: play.clock,
          replay: play.replay,
        }
  const ir = kind === 'scenario' ? scenarioSchema : gameSchema
  return {
    kind,
    aliases: [kind + 's'],
    summary:
      kind === 'game'
        ? 'A game declaration or composition'
        : 'A game with clock, seed and scheduled inputs',
    operations: [
      ...(kind === 'scenario' ? scenarioEdits : [composeGameOperation]),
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
          }),
          z.record(z.string(), z.json()),
        ]),
        async run({ env }, args) {
          const { plan, doc } = await program(env, args, kind)
          if (args.passThrough) return doc
          return {
            valid: true,
            kind,
            entities: plan.ir.entities.length,
            systems: plan.ir.systems.length,
          }
        },
      }),
      operation({
        ...readFile,
        verb: 'compile',
        summary: 'Produce self-contained, replayable IR',
        args: z.strictObject({ ...inputs, passThrough }),
        result: ir,
        run: async ({ env }, args) => (await program(env, args, kind)).ir,
      }),
      operation({
        ...readFile,
        verb: 'explain',
        summary: 'Show the compiler dependency graph and execution order',
        args: z.strictObject(inputs),
        result: graph,
        run: async ({ env }, args) => (await program(env, args, kind)).plan.graph,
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
            verb === 'replay' && kind === 'game' ? { ...playback, replay: text } : playback,
          ),
          result: execution,
          async run({ env }, args) {
            const data = await program(env, args, kind)
            return simulate(data, args.trace, (run) => ({
              kind: data.kind,
              seed: data.seed,
              graph: data.plan.graph,
              state: run.inspect(),
              ...(data.kind === 'scenario' && { inputs: data.inputs }),
              ...(data.clock && { time: data.clock.timeAt(seconds(run.time)).toJSON() }),
            }))
          },
        }),
      ),
    ],
  }
}

const system: Resource = {
  kind: 'system',
  async identifiers({ env, file, data, plugins }) {
    return file ? (await program(env, { file, data, plugins })).plan.ir.systems.map((s) => s.id) : []
  },
  aliases: ['systems'],
  identifier: entityId,
  summary: 'A game system bound by the compiler',
  operations: [
    operation({
      ...readFile,
      verb: 'explain',
      id: 'required',
      summary: 'Show the system rules, component reads and writes',
      args: z.strictObject(author),
      result: z.strictObject({
        id: entityId,
        query: z.array(entityId),
        rules: z.array(z.json()),
        reads: z.array(z.string()),
        writes: z.array(z.string()),
      }),
      async run({ env, command }, args) {
        const { plan } = await program(env, args)
        const id = command.resource.id!
        const index = plan.ir.systems.findIndex((system) => system.id === id)
        if (index < 0) reject('system.missing', ['resource', 'id'], '시스템을 찾을 수 없습니다.', { id })
        const rules = plan.graph.rules.filter(
          (rule) => rule.path[0] === 'systems' && rule.path[1] === index,
        )
        const targets = (key: 'reads' | 'writes') => [...new Set(rules.flatMap((rule) => rule[key]))]
        return {
          id,
          query: plan.ir.systems[index].query,
          rules,
          reads: targets('reads'),
          writes: targets('writes'),
        }
      },
    }),
  ],
}

const component: Resource = {
  kind: 'component',
  async identifiers({ env, file, data, plugins }) {
    if (!file) return []
    const { plan } = await program(env, { file, data, plugins })
    return plan.ir.entities.flatMap((entity) => entity.components.map((c) => entity.id + '.' + c.id))
  },
  aliases: ['components'],
  summary: 'A qualified component (entity.component)',
  operations: [
    operation({
      ...readFile,
      verb: 'explain',
      id: 'required',
      summary: 'Follow transitive data dependencies in compiler order',
      args: z.strictObject(author),
      result: z.strictObject({
        id: z.string(),
        dependencies: z.array(z.json()),
        writers: z.array(z.json()),
      }),
      async run({ env, command }, args) {
        const { plan } = await program(env, args)
        const id = command.resource.id!
        const [entity, component, ...extra] = id.split('.')
        if (!entity || !component || extra.length || !plan.has({ kind: 'ref', entity, component }))
          reject('component.missing', ['resource', 'id'], 'entity.component를 확인하세요.', { id })
        const nodes = new Map(plan.graph.nodes.map((n) => [n.id, n]))
        const required = new Set([id])
        for (const key of required) for (const input of nodes.get(key)?.inputs ?? []) required.add(input)
        const dependencies = plan.graph.nodes.filter((node) => required.has(node.id))
        const writers = plan.graph.rules.filter((rule) => rule.writes.some((key) => required.has(key)))
        return { id, dependencies, writers }
      },
    }),
  ],
}

const replay: Resource = {
  kind: 'replay',
  aliases: ['replays'],
  summary: 'A recording of ordered game inputs',
  operations: [
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check replay order and event structure',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([z.strictObject({ valid: z.literal(true), inputs: z.int() }), replaySchema]),
      async run({ env }, args) {
        const inputs = (await readSource(env, args)).interpret(replaySchema.parse)
        return args.passThrough ? inputs : { valid: true, inputs: inputs.length }
      },
    }),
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
        at: play.at,
        seed: play.seed,
        clock: play.clock,
        passThrough,
      }),
      result: snapshotSchema,
      async run({ env }, args) {
        const data = await program(env, args)
        const events = observe(false, undefined, data.diagnose)
        const run = prepare(data, events.observers)
        try {
          const result = run.tryAdvanceTo(data.at)
          if (!result.ok)
            throw new ObservedFailure(
              result.error,
              { state: run.inspect(), replayCursor: run.replayCursor, ...events.report() },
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
      args: z.strictObject({ ...source, at: play.at, trace: play.trace }),
      result: z.strictObject({ kind: z.literal('snapshot'), state, ...eventFields }),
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
  system,
  component,
  replay,
  snapshot,
]
