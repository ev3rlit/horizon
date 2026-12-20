import { z } from 'zod'
import { sourceSpanSchema, type SourceSpan } from './diagnostics.js'
import { compileMusic, compileSoundtrack } from './audio/index.js'
import { frameAt } from './audio/envelope.js'
import { ticks } from './chrono/ticks.js'
import { id } from './identifier.js'
import { EngineFault, type SourcePath } from './result.js'

type Locate = (path: SourcePath) => SourceSpan
const count = z.int().nonnegative()
const located = z.strictObject({ id, source: sourceSpanSchema })
export const musicReviewSchema = z.strictObject({
  id,
  stems: z.array(located).nonempty(),
  routes: z.array(
    located.extend({
      target: id,
      duration: z.number().nonnegative(),
      entity: id.optional(),
    }),
  ),
  outputs: count,
  transitions: z.array(
    z.strictObject({
      tick: count,
      length: count,
      route: id,
      output: count,
      source: sourceSpanSchema,
    }),
  ),
  duration: z.number().nonnegative(),
  frame: z
    .strictObject({
      time: z.number().nonnegative(),
      target: id,
      progress: z.number().min(0).max(1),
      output: count.optional(),
      gains: z.array(z.number().nonnegative()).nonempty().readonly(),
    })
    .optional(),
})
export type MusicReview = z.infer<typeof musicReviewSchema>

/** Source spans stay in the authoring layer. The reusable score and its
 * recording hold only domain data and never retain an editor or path. */
export function reviewMusic(
  kind: 'music' | 'soundtrack',
  doc: unknown,
  locate: Locate,
  time?: number,
): MusicReview {
  const take = kind === 'soundtrack' ? compileSoundtrack(doc) : undefined
  const prefix = take ? ['music'] : []
  const music = take?.music ?? compileMusic(doc)
  const result: MusicReview = {
    id: music.ir.id,
    stems: music.stems.map(({ id, source }) => ({ id, source: locate([...prefix, ...source, 'id']) })),
    routes: music.routes.map(({ id, target, entity, duration, source }) => ({
      id,
      target: music.stems[target].id,
      duration,
      ...(entity && { entity }),
      source: locate([...prefix, ...source, 'fade', 'target']),
    })),
    outputs: take?.ir.outputs.length ?? 0,
    transitions:
      take?.transitions.map(({ tick, length, route, output }) => ({
        tick,
        length,
        route,
        output,
        source: locate(['outputs', output, 'name']),
      })) ?? [],
    duration: take?.duration ?? 0,
  }
  if (time !== undefined) {
    if (take) {
      const frame = take.read(time)
      if (!frame.ok) throw new EngineFault(frame.error)
      result.frame = frame.value
    } else result.frame = frameAt(music, undefined, ticks(time), new Float64Array(music.stems.length))
  }
  return result
}
