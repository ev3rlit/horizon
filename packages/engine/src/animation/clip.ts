import { z } from 'zod'
import { id } from '../identifier.js'
import { checkTree, freeze } from '../declarations.js'
import {
  attempt,
  EngineFault,
  issue,
  ok,
  type Result,
  type Success,
  type SourcePath,
} from '../result.js'
import { quantity, type Quantity, type Unit, type Range } from '../units/index.js'
import { type Part } from '../composition/dsl.js'
import { type Seconds } from '../composition/schema.js'
import { withParts, type ResultPart } from '../composition/parts.js'
import { animate, type Signal, type Clock } from '../signals/schema.js'
import { prepareTrack, readTick, trackSchema, type Track } from './track.js'

const channelSchema = z.strictObject({ kind: z.literal('channel'), id, track: trackSchema })
export const clipSchema = z.strictObject({
  kind: z.literal('clip'),
  version: z.literal(1),
  channels: z.array(channelSchema).min(1).max(128),
})
export type Channel<Name extends string = string, U extends Unit = Unit> = {
  kind: 'channel'
  id: Name
  track: Track<U>
}
export type Clip<Row extends Channel = Channel> = {
  kind: 'clip'
  version: 1
  channels: Row[]
}
export type Pose<C extends Clip = Clip> = {
  readonly [Row in C['channels'][number] as Row['id']]: Quantity<Row['track']['unit']>
}
type Limits<C extends Clip> = {
  readonly [Row in C['channels'][number] as Row['id']]: Range<Row['track']['unit']>
}
export type ClipSignals<C extends Clip, T extends Clock> = {
  readonly [Row in C['channels'][number] as Row['id']]: Signal<Row['track']['unit'], T>
}
type Contribution<T> = T extends Channel
  ? T
  : T extends Clip
    ? T['channels'][number]
    : T extends readonly (infer P)[]
      ? Contribution<P>
      : T extends Success<infer P>
        ? Contribution<P>
        : never

export const channel = <const Name extends string, U extends Unit>(
  id: Name,
  track: Track<U>,
): Channel<Name, U> => ({ kind: 'channel', id, track })

/** Combining clips only groups channels. Each track retains its mode and
 * its duration. No normalization silently changes the playhead. */
export function clip<const P extends readonly Part<Channel | Clip>[]>(
  ...parts: P
): Clip<Contribution<P[number]>>
export function clip(...parts: Part<Channel | Clip>[]): Clip {
  const channels: Channel[] = []
  for (const part of parts.flat()) {
    if (part.kind === 'clip') channels.push(...part.channels)
    else channels.push(part)
  }
  return { kind: 'clip', version: 1, channels }
}
export function clipResult<const P extends readonly ResultPart<Channel | Clip>[]>(
  ...parts: P
): Result<Clip<Contribution<P[number]>>>
export function clipResult(...parts: ResultPart<Channel | Clip>[]) {
  return withParts<Channel | Clip, Clip>(parts, (items) => clipSchema.parse(clip(items)) as Clip)
}

export type ClipPlan<C extends Clip = Clip> = Readonly<{
  ir: C
  /** Last authored key, independent of subsequent looping. */
  duration: Seconds
  bounds: Limits<C>
  read(time: number): Result<Pose<C>>
  signals<T extends Clock>(time: Signal<'s', T>): ClipSignals<C, T>
}>

export function prepareClip(data: z.output<typeof clipSchema>, path: SourcePath = []) {
  const seen = new Map<string, number>()
  const rows = data.channels.map(({ id, track }, index) => {
    const at = [...path, 'channels', index]
    const first = seen.get(id)
    if (first !== undefined)
      throw new EngineFault(
        issue('animation.duplicate', {
          phase: 'compile',
          path: [...at, 'id'],
          context: { id, first },
        }),
      )
    seen.set(id, index)
    const { ir, duration, bounds, sampleTick } = prepareTrack(track, [...at, 'track'])
    return { id, ir, duration, bounds, sampleTick, path: at }
  })
  const duration = rows.reduce(
    (latest, row) => (row.duration > latest ? row.duration : latest),
    rows[0].duration,
  )
  const bounds = Object.freeze(Object.fromEntries(rows.map((row) => [row.id, row.bounds])))
  function readPose(tick: number): Pose {
    const pose: Record<string, Quantity> = {}
    for (const row of rows) pose[row.id] = Object.freeze(quantity(row.ir.unit, row.sampleTick(tick)))
    return Object.freeze(pose)
  }
  function read(time: number): Result<Pose> {
    const tick = readTick(time)
    return typeof tick === 'number' ? ok(readPose(tick)) : tick
  }
  function signals<T extends Clock>(time: Signal<'s', T>) {
    return Object.freeze(Object.fromEntries(rows.map((row) => [row.id, animate(row.ir, time)])))
  }
  return { ir: data as Clip, duration, bounds, read, rows, signals }
}

export function compileClip<C extends Clip>(input: C): ClipPlan<C>
export function compileClip(input: unknown): ClipPlan
export function compileClip(input: unknown): ClipPlan {
  checkTree(input)
  const { ir, duration, bounds, read, signals } = prepareClip(freeze(clipSchema.parse(input)))
  return Object.freeze({ ir, duration, bounds, read, signals })
}
export function compileClipResult<C extends Clip>(input: C): Result<ClipPlan<C>>
export function compileClipResult(input: unknown): Result<ClipPlan>
export function compileClipResult(input: unknown) {
  return attempt(() => compileClip(input), 'compile', 'animation.invalid')
}
export function inspectClip({ ir, duration, bounds }: ClipPlan) {
  return freeze({
    duration,
    channels: ir.channels.map(({ id, track }) => ({
      id,
      mode: track.mode,
      duration: track.keys[track.keys.length - 1].at,
      keys: track.keys.length,
      bounds: bounds[id],
    })),
  })
}
