import type { Rate } from './clock.js'
import type { Quat } from '../camera/space.js'
export type Value = number | Quat | string | boolean
export type Key = Readonly<{
  id?: string
  at: number
  value: Value
  mode?: 'linear' | 'step' | 'hermite'
  inSlope?: number
  outSlope?: number
}>
export type Marker = Readonly<{
  id: string
  at: number
  kind?: 'mark' | 'action' | 'annotation' | 'audio' | 'state'
  value?: Value
}>
export type Clip = Readonly<{
  kind: 'clip'
  id: string
  length: number
  keys: readonly Key[]
  markers: readonly Marker[]
  revision: number
}>
export type Sequence = Readonly<{
  kind: 'sequence'
  id: string
  length: number
  rate: Rate
  lanes: readonly Lane[]
  revision: number
}>
export type Warp = readonly (readonly [number, number])[]
export type Span = readonly [number, number]
export type Placement = Readonly<{
  id: string
  source: Clip | Sequence
  parent: Span
  sourceIn: number
  repeat: number
  order: number
  weight: number
  warp?: Warp
  binding?: string
  branch?: string
  originId?: string
  window?: Span
}>
export type Lane = Readonly<{
  id: string
  port: string
  type: 'scalar' | 'rotation' | 'integer' | 'caption' | 'boolean' | 'audio' | 'event'
  unit: string
  clock?: string
  gap: Value | { hold: Value } | { error: true }
  mix: 'exclusive' | 'weighted' | 'add'
  placements: readonly Placement[]
}>

/** Declare a reusable source with unmodified keys and markers. */
export function clip(
  definition: Pick<Clip, 'id' | 'length'> & Partial<Pick<Clip, 'revision' | 'markers' | 'keys'>>,
): Clip {
  return { kind: 'clip', revision: 1, markers: [], keys: [], ...definition }
}
/** Compose one typed track. Each port has one owning track. */
export function lane(spec: Lane): Lane {
  return { ...spec }
}
/** Compose an editable sequence on its own clock. */
export function sequence(
  spec: Omit<Sequence, 'kind' | 'revision' | 'rate'> & Partial<Pick<Sequence, 'revision' | 'rate'>>,
): Sequence {
  return { kind: 'sequence', revision: 1, rate: [24, 1], ...spec }
}
/** Derive a new sequence without touching the original. */
export function derive(source: Sequence, patch: Partial<Omit<Sequence, 'kind'>>): Sequence {
  return { ...source, revision: source.revision + 1, ...patch }
}
/** Place either a clip or a nested sequence. Use binding to select a nested output. */
export function place(
  id: string,
  source: Clip | Sequence,
  start: number,
  options: Partial<Omit<Placement, 'id' | 'source' | 'parent' | 'originId' | 'window'>> & {
    duration?: number
  } = {},
): Placement {
  const { duration = source.length, ...config } = options
  return {
    id,
    source,
    sourceIn: 0,
    order: 0,
    weight: 1,
    repeat: 1,
    parent: [start, start + duration],
    ...config,
  }
}
/** Map one traversal through a piecewise linear warp, preserving the authored source keys. */
export function retime(p: Placement, warp: Warp): Placement {
  return { ...p, warp, parent: [p.parent[0], p.parent[0] + (warp.at(-1)?.[0] ?? 0) * p.repeat] }
}
/** Repeat an existing mapping rather than stretching it. */
export function repeat(p: Placement, count: number): Placement {
  return {
    ...p,
    repeat: count,
    parent: [p.parent[0], p.parent[0] + ((p.parent[1] - p.parent[0]) / p.repeat) * count],
  }
}
/** Split evaluation windows, retaining the original placement path and event ownership on the left. */
export function split(p: Placement, at: number, rightId: string): readonly [Placement, Placement] {
  const [a, b] = p.window ?? p.parent
  if (!(at > a && at < b)) throw RangeError('cine.range')
  return [
    { ...p, window: [a, at] },
    { ...p, id: rightId, originId: p.originId ?? p.id, window: [at, b] },
  ]
}
