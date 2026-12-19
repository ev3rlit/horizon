import { z } from 'zod'
import {
  compileClock,
  compilePersistence,
  memoryStore,
  microseconds,
  persistenceSchema,
  restoreGame,
  saveSchema,
} from './core.js'
import { inspectSession, reference } from './checkpoints.js'
import { passThrough, runFile, state } from './contracts.js'
import { readSource, source } from './input.js'
import { sessionRef } from './journal.js'
import { elapsed, play } from './program.js'
import { checkCancelled, ObservedFailure, reject, text, unwrap } from './protocol.js'
import { operation } from './registry.js'

const point = z.strictObject({ time: z.number(), revision: z.int().nonnegative() })
const report = persistenceSchema.pick({ id: true, gameVersion: true }).extend({
  slot: saveSchema.shape.slot,
  source: sessionRef,
  state,
  revision: z.int().nonnegative(),
  savedAt: z.number().nullable(),
  steps: z.array(point),
})

/** Never attach a watcher to the published session. Each boundary flushes
 * all synchronous notifications once, using the engine's in-memory store. */
export const simulateAutosaves = operation({
  ...runFile,
  verb: 'simulate',
  id: 'required',
  session: 'required',
  summary: 'Test saveOnChange with a detached session, flushing after each requested time',
  args: z.strictObject({
    ...source,
    passThrough,
    at: play.at,
    steps: z
      .array(text)
      .min(1)
      .max(256)
      .describe('JSON array of elapsed times or clock instants')
      .optional(),
  }),
  result: z.union([report, saveSchema]),
  async run({ env, command }, args) {
    if (args.at && args.steps)
      reject('input.conflict', ['arguments', 'steps'], '시각 하나와 시각 목록 중 하나만 지정하세요.')
    const input = args.steps ?? (args.at ? [args.at] : undefined)
    if (!input)
      reject('input.required', ['arguments', 'at'], '저장 조건을 확인할 시각이나 목록을 지정하세요.')
    const slot = command.resource.id!
    const doc = await readSource(env, args)
    const policy = doc.interpret((raw) => compilePersistence(raw, memoryStore(), env.migrations))
    const { id, gameVersion } = policy.ir
    const { source, checkpoint, clock } = await inspectSession(
      env,
      command.context.session!,
      (run, session, revision) => ({
        source: reference(session, revision),
        checkpoint: run.snapshot(),
        clock: session.clock && compileClock(session.clock),
      }),
    )
    const times = input.map((value, i) =>
      elapsed(value, clock, args.steps ? ['arguments', 'steps', i] : ['arguments', 'at']),
    )
    const run = restoreGame(checkpoint)
    try {
      const watch = doc.interpret(() => unwrap(policy.watch(slot, run)))
      const steps: z.output<typeof point>[] = []
      let closed
      try {
        for (const time of times) {
          checkCancelled(env.signal)
          const progress = run.tryAdvanceTo(time)
          const saved = await watch.flush()
          if (!progress.ok)
            throw new ObservedFailure(progress.error, {
              applied: false,
              state: run.inspect(),
              replayCursor: run.replayCursor,
              steps,
            })
          steps.push({ time: run.time, revision: unwrap(saved) })
        }
      } finally {
        closed = await watch.close()
      }
      checkCancelled(env.signal)
      const revision = unwrap(closed)
      const latest =
        revision || args.passThrough ? unwrap(await policy.load(slot, env.signal)) : undefined
      if (args.passThrough) return latest
      return {
        source,
        id,
        gameVersion,
        slot,
        state: run.inspect(),
        revision,
        savedAt: latest ? microseconds(latest.snapshot.tick) : null,
        steps,
      }
    } finally {
      run.dispose()
    }
  },
})
