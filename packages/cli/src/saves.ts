import { z } from 'zod'
import {
  compilePersistence,
  memoryStore,
  persistenceSchema,
  readSave,
  restoreGame,
  saveSchema,
  type Save,
  type SaveStore,
} from './core.js'
import { simulateAutosaves } from './autosave.js'
import { inspectSession, resume } from './checkpoints.js'
import { passThrough, readFile, runFile, state } from './contracts.js'
import { readSource, source, type Diagnose, type Source } from './input.js'
import { captureNetwork, networkCapture } from './network.js'
import { eventFields, play, atOrTick, timeline, type PlaybackTime } from './program.js'
import { reject, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

export async function policyFrom(env: Environment, args: Source, store: SaveStore = memoryStore()) {
  const input = await readSource(env, args)
  return input.interpret((raw) => compilePersistence(raw, store, env.migrations))
}

const policies: Resource = {
  kind: 'persistence',
  identifier: saveSchema.shape.slot,
  summary: 'Game versions, change subscriptions and named migration policies',
  schemas: { persistence: persistenceSchema },
  operations: [
    simulateAutosaves,
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Compile a persistence policy with registered host migrations',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([
        persistenceSchema,
        persistenceSchema
          .pick({ id: true, gameVersion: true })
          .extend({ valid: z.literal(true), policies: z.int() }),
      ]),
      async run({ env }, args) {
        const { ir } = await policyFrom(env, args)
        return args.passThrough
          ? ir
          : { valid: true, id: ir.id, gameVersion: ir.gameVersion, policies: ir.policies.length }
      },
    }),
  ],
}

export const saveInfo = saveSchema.pick({ id: true, gameVersion: true, revision: true, slot: true })
export const inspection = saveInfo.extend({
  kind: z.literal('save'),
  state,
  tick: timeline.tick,
  ...eventFields,
})
export function inspectSave(
  { snapshot, id, slot, gameVersion, revision }: Save,
  args: PlaybackTime,
  diagnose?: Diagnose,
) {
  return { kind: 'save', id, slot, gameVersion, revision, ...resume(snapshot, args, diagnose) }
}

const saves: Resource = {
  kind: 'save',
  aliases: ['saves'],
  summary: 'A portable versioned game save',
  schemas: { save: saveSchema },
  identifier: saveSchema.shape.slot,
  operations: [
    operation({
      ...runFile,
      verb: 'create',
      id: 'required',
      session: 'optional',
      summary: 'Create a portable save from a session or a local network authority',
      args: z.strictObject({ ...source, ...networkCapture.shape, passThrough }),
      result: saveSchema,
      async run({ command, env }, args) {
        const { session } = command.context
        if (session) {
          for (const key of networkCapture.keyof().options) {
            if (args[key] !== undefined)
              reject(
                'input.conflict',
                ['arguments', key],
                '세션과 새 네트워크 입력을 함께 지정할 수 없습니다.',
              )
          }
        } else if (!args.network) {
          reject('context.session', ['context', 'session'], '원본 세션 또는 네트워크를 지정하세요.')
        }
        const policy = await policyFrom(env, args)
        const slot = command.resource.id!
        const snapshot = session
          ? await inspectSession(env, session, (run) => run.snapshot())
          : await captureNetwork(env, args)
        unwrap(await policy.save(slot, { snapshot: () => snapshot }, 0, env.signal))
        return unwrap(await policy.load(slot, env.signal))
      },
    }),
    operation({
      ...runFile,
      verb: 'validate',
      summary: 'Validate a save and restore all checkpoint references',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([saveSchema, saveInfo.extend({ valid: z.literal(true), state })]),
      async run({ env }, args) {
        const input = await readSource(env, args)
        const value = input.interpret(readSave)
        const run = input.interpret(() => restoreGame(value.snapshot))
        try {
          const { slot, id, revision, gameVersion } = value
          return args.passThrough
            ? value
            : { valid: true, slot, id, revision, gameVersion, state: run.inspect() }
        } finally {
          run.dispose()
        }
      },
    }),
    operation({
      ...runFile,
      verb: 'inspect',
      summary: 'Replay a detached save without modifying its slot',
      args: z.strictObject({ ...source, ...timeline, trace: play.trace }),
      conditions: [atOrTick],
      result: inspection,
      async run({ env }, args) {
        const input = await readSource(env, args)
        return inspectSave(input.interpret(readSave), args, input.diagnose)
      },
    }),
  ],
}
export const saveResources = [policies, saves]
