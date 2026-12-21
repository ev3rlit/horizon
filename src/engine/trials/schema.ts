import { z } from 'zod'
import type { Part } from '../composition/dsl.js'
import {
  gameSchema,
  id,
  referenceSchema,
  timeUnit,
  type Seconds,
  type Game,
  type Ref,
} from '../composition/schema.js'
import { recordingSchema, type Recording } from '../composition/recording.js'
import { outputSchema, effectChangeSchema, decisionSchema } from '../composition/events.js'
import { errorSchema, resultSchema } from '../result.js'
import { gameTable } from '../composition/game-tree.js'
import { freeze, walkData } from '../declarations.js'

const run = z.strictObject({ kind: z.literal('trial'), id, recording: recordingSchema })
export const trialsSchema = z.strictObject({
  kind: z.literal('trials'),
  version: z.literal(1),
  game: gameSchema,
  signals: z.array(referenceSchema).min(1).max(128),
  runs: z.array(run).min(1).max(2048),
})
export type Trials = z.infer<typeof trialsSchema>
export type Trial = Trials['runs'][number]
export function trial(id: string, recording: Recording): Trial {
  walkData(recording)
  return freeze(run.parse({ kind: 'trial', id, recording }))
}
export function seeds(
  prefix: string,
  base: Omit<Recording, 'seed'>,
  ...values: Part<number>[]
): readonly Trial[] {
  walkData(base)
  return Object.freeze(values.flat().map((seed) => trial(prefix + '-' + seed, { ...base, seed })))
}
export function trials(base: Game | Trials, ...parts: Part<Trial | Ref>[]): Trials {
  const game = 'game' in base ? base.game : base
  const signals = 'signals' in base ? [...base.signals] : []
  const runs = 'runs' in base ? [...base.runs] : []
  for (const item of parts.flat()) {
    if (item.kind === 'ref') signals.push(item)
    else runs.push(item)
  }
  return readTrials({ kind: 'trials', version: 1, game, signals, runs })
}
export function readTrials(source: unknown): Trials {
  walkData(source, { table: gameTable, independent: (path) => path.length === 1 && path[0] === 'game' })
  return freeze(trialsSchema.parse(source))
}

/** Clamp observation time without dropping future commands, changing the
 * source, or extending a shorter recording. Can be reapplied before dispatch. */
export function until(through: Seconds) {
  const limit = timeUnit.parse(through)
  return (source: unknown): Trials => {
    const ir = readTrials(source)
    return freeze({
      ...ir,
      runs: ir.runs.map((row) =>
        row.recording.through <= limit
          ? row
          : { ...row, recording: { ...row.recording, through: limit } },
      ),
    })
  }
}

const frame = z.int().nonnegative()
const event = z.discriminatedUnion('kind', [
  z.strictObject({ frame, kind: z.literal('output'), output: outputSchema }),
  z.strictObject({ frame, kind: z.literal('decision'), decision: decisionSchema }),
  z.strictObject({ frame, kind: z.literal('effect'), effect: effectChangeSchema }),
  z.strictObject({
    frame,
    kind: z.literal('error'),
    handling: z.enum(['handled', 'unhandled']),
    error: errorSchema,
  }),
])
export type TrialEvent = z.infer<typeof event>
export const trialTraceSchema = z.strictObject({
  complete: z.boolean(),
  ticks: z.array(z.int().nonnegative()).min(1).max(200000),
  cursors: z.array(z.int().nonnegative()),
  values: z.record(z.string(), z.array(z.number())),
  events: z.array(event),
})
export type TrialTrace = z.infer<typeof trialTraceSchema>
export const trialReportSchema = z
  .array(z.strictObject({ id, result: resultSchema(trialTraceSchema) }))
  .min(1)
  .max(2048)
export type TrialReport = z.infer<typeof trialReportSchema>
