import { z } from 'zod'
import { sourceSpanSchema, type SourceSpan } from './diagnostics.js'
import { compileMusic, compileSoundtrack } from './audio/index.js'
import { frameAt } from './audio/envelope.js'
import { through, ticks } from './chrono/ticks.js'
import { compileVfx, compileVfxSequence, layerStyleSchema, type LayerLayout } from './vfx/index.js'
import { id } from './identifier.js'
import { EngineFault, type SourcePath } from './result.js'

type Locate = (path: SourcePath) => SourceSpan
const count = z.int().nonnegative()
const located = z.strictObject({ id, source: sourceSpanSchema })
const windowSchema = z.strictObject({
  previousTick: count.optional(),
  nextTick: count.optional(),
})
export type MediaWindow = z.infer<typeof windowSchema>

/** Seek to a change, strictly before or after the current tick. For a
 * repeated pattern only the two neighboring launches can win for each
 * relative boundary. This does not expand layers × bursts. */
function windowAt(time: number, stops: Iterable<number>, launches?: Float64Array): MediaWindow {
  const now = ticks(time)
  const result: MediaWindow = {}
  function add(tick: number) {
    if (tick < now && (result.previousTick === undefined || result.previousTick < tick))
      result.previousTick = tick
    if (tick > now && (result.nextTick === undefined || tick < result.nextTick)) result.nextTick = tick
  }
  add(0)
  for (const offset of stops) {
    if (!launches) {
      add(offset)
      continue
    }
    const left = through(launches, now - offset - 1) - 1
    const right = through(launches, now - offset)
    if (left >= 0) add(launches[left] + offset)
    if (right < launches.length) add(launches[right] + offset)
  }
  return result
}
export const musicReviewSchema = z.strictObject({
  window: windowSchema.optional(),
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

function* musicStops({ transitions }: MusicReview) {
  for (const [index, t] of transitions.entries()) {
    yield t.tick
    // The intended end of an interrupted fade is no longer a stop.
    if (t.tick + t.length <= (transitions[index + 1]?.tick ?? Infinity)) yield t.tick + t.length
  }
}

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
    result.window = windowAt(time, musicStops(result))
    if (take) {
      const frame = take.read(time)
      if (!frame.ok) throw new EngineFault(frame.error)
      result.frame = frame.value
    } else result.frame = frameAt(music, undefined, ticks(time), new Float64Array(music.stems.length))
  }
  return result
}

const nonnegative = z.number().nonnegative()
const layerSample = z.strictObject({
  id,
  burst: count.optional(),
  count: z.int().positive(),
  age: nonnegative,
  radius: nonnegative,
  opacity: nonnegative.max(1),
})
export const vfxReviewSchema = z.strictObject({
  id,
  capacity: count,
  span: nonnegative,
  duration: nonnegative,
  order: z.array(id).readonly(),
  layers: z.array(
    located.extend({
      ...layerStyleSchema.shape,
      count: z.int().positive(),
      start: nonnegative,
      end: nonnegative,
      after: z.array(id).readonly(),
    }),
  ),
  bursts: z.array(z.strictObject({ at: nonnegative, source: sourceSpanSchema })).optional(),
  peak: count.optional(),
  frame: z.strictObject({ particles: count, active: z.array(layerSample) }).optional(),
  window: windowSchema.optional(),
})
export type VfxReview = z.infer<typeof vfxReviewSchema>
function* layerStops(layers: readonly LayerLayout[]) {
  yield 0
  for (const layer of layers) {
    yield ticks(layer.start)
    yield ticks(layer.end)
  }
}

export function reviewVfx(
  kind: 'vfx' | 'vfxSequence',
  doc: unknown,
  locate: Locate,
  time?: number,
): VfxReview {
  const take = kind === 'vfxSequence' ? compileVfxSequence(doc) : undefined
  const effect = take?.effect ?? compileVfx(doc)
  const prefix = take ? ['effect'] : []
  const result: VfxReview = {
    id: effect.ir.id,
    capacity: effect.capacity,
    span: effect.duration,
    duration: take?.duration ?? effect.duration,
    order: effect.order,
    layers: effect.layers.map(({ id, source, shape, color, count, start, end, after }) => ({
      id,
      shape,
      color,
      count,
      start,
      end,
      after,
      source: locate([...prefix, ...source, 'id']),
    })),
    ...(take && {
      peak: take.peak,
      bursts: take.ir.bursts.map(({ at }, index) => ({ at, source: locate(['bursts', index, 'at']) })),
    }),
  }
  if (time === undefined) return result
  const active: z.infer<typeof layerSample>[] = []
  if (take) {
    const sampled = take.read(time)
    if (!sampled.ok) throw new EngineFault(sampled.error)
    for (const { index, frame } of sampled.value)
      for (const { id, points, age, radius, opacity } of frame.layers)
        active.push({ id, burst: index, count: points.length, age, radius, opacity })
  } else {
    const sampled = effect.sample(time)
    if (!sampled.ok) throw new EngineFault(sampled.error)
    active.push(...sampled.value.layers)
  }
  result.frame = { particles: active.reduce((sum, l) => sum + l.count, 0), active }
  result.window = windowAt(
    time,
    layerStops(effect.layers),
    take && Float64Array.from(take.ir.bursts, (b) => ticks(b.at)),
  )
  return result
}
