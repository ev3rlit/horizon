import type { z } from 'zod'
import { conflict, gameFragments } from './assembly.js'
import { withParts, type ResultPart } from './parts.js'
import { defineWorld, type World, type worldSchema } from '../world.js'
import { fps } from '../shot.js'
import type { Part, GamePart } from './dsl.js'
import type { Binding, Score } from './frame.js'
import type { Seconds, GameInput } from './schema.js'

type Input = z.input<typeof worldSchema>
type Key = Exclude<keyof Input, 'name' | 'version' | 'simulation'>
type Structure = Input['architecture']['features'][number]
type Meadow = NonNullable<Input['meadows']>[number]
type RockField = NonNullable<Input['rocks']>[number]
type Bookmark = NonNullable<Input['bookmarks']>[number]
export type Frames = number & { readonly __unit: 'frames' }
type Section<K extends Key> = { kind: 'section'; id: K; value: Input[K] }
type AnySection = { [K in Key]: Section<K> }[Key]
type Playback = { kind: 'section'; id: 'simulation'; value: Pick<Score, 'intensity' | 'enabled'> }
export type WorldPart =
  | World
  | AnySection
  | Playback
  | { kind: 'override'; item: AnySection | Playback }
  | GamePart
  | Binding
  | GameInput

function section<K extends Key>(id: K) {
  return (value: Input[K]): Section<K> => ({ kind: 'section', id, value })
}
export const projection = section('projection')
export const seed = section('seed')
export const terrain = section('terrain')
export const water = section('water')
export const atmosphere = section('environment')
export const rendering = section('render')
export const simulation = (value: Playback['value']): Playback => ({
  kind: 'section',
  id: 'simulation',
  value,
})
function structure<K extends Structure['kind']>(kind: K) {
  return (id: string, shape: Omit<Extract<Structure, { kind: K }>, 'id' | 'kind'>) => ({
    ...shape,
    id,
    kind,
  })
}
export const viaduct = structure('viaduct')
export const halo = structure('halo')
export const spire = structure('spire')
export const architecture = (
  materials: Omit<Input['architecture'], 'features'>,
  ...features: Part<Structure>[]
) => section('architecture')({ ...materials, features: features.flat() })
export const rockField = (id: string, field: Omit<RockField, 'id'>): RockField => ({ ...field, id })
export const rockFields = (...fields: Part<RockField>[]) => section('rocks')(fields.flat())
function grass(family: Meadow['family']) {
  return (id: string, field: Omit<Meadow, 'id' | 'family'>): Meadow => ({ ...field, id, family })
}
export const sedge = grass('sedge')
export const cotton = grass('cotton')
export const meadows = (...fields: Part<Meadow>[]) => section('meadows')(fields.flat())
export const shot = (
  at: Seconds,
  eye: World['camera'][number]['eye'],
  target: World['camera'][number]['target'],
  fov: number,
) => ({ at, eye, target, fov })
export const camera = (...shots: Part<Input['camera'][number]>[]) => section('camera')(shots.flat())
export function frames(value: number) {
  if (!Number.isInteger(value) || value < 0 || value > 3600 * fps)
    throw new RangeError('북마크 프레임은 1시간 이내의 0 이상 정수여야 합니다.')
  return value as Frames
}
export const bookmark = (
  id: string,
  label: string,
  frame: Frames,
  pose: Omit<Bookmark, 'id' | 'label' | 'frame'>,
): Bookmark => ({ ...pose, id, label, frame })
export const bookmarks = (...views: Part<Bookmark>[]) => section('bookmarks')(views.flat())

/** Lower a typed composition into the same strict, editable document as a v1 JSON world. */
export function world(name: string, ...parts: Part<WorldPart>[]): World {
  const sections = new Map<string, unknown>()
  const nodes = gameFragments()
  const bindings: Binding[] = []
  let inputs: GameInput[] | undefined
  function put(id: string, value: unknown, index: number, replace = false) {
    if (replace !== sections.has(id)) conflict(replace ? 'missing' : 'duplicate', 'sections', id, index)
    sections.set(id, value)
  }
  for (const [index, part] of parts.flat().entries()) {
    if ('version' in part && 'terrain' in part) {
      // Reopen the same concrete sections and game nodes. Only the name
      // is supplied by the enclosing work. Explicit refs retain their IDs.
      const template = defineWorld(part)
      for (const [id, value] of Object.entries(template))
        if (id !== 'version' && id !== 'name' && id !== 'simulation') put(id, value, index)
      if (template.simulation) {
        const { game, bindings: outputs, inputs: replay, ...options } = template.simulation
        put('simulation', options, index)
        nodes.add(index, game)
        bindings.push(...outputs)
        if (replay) (inputs ??= []).push(...replay)
      }
    } else if ('version' in part) nodes.add(index, part)
    else if (!('kind' in part)) (inputs ??= []).push(part)
    else if (part.kind === 'bind') bindings.push(part)
    else if (
      part.kind === 'entity' ||
      part.kind === 'system' ||
      part.kind === 'query' ||
      part.kind === 'relationType'
    )
      nodes.add(index, part)
    else if (part.kind === 'section') put(part.id, part.value, index)
    else if (part.item.kind === 'section') put(part.item.id, part.item.value, index, true)
    else nodes.add(index, { kind: 'override', item: part.item })
  }
  const options = sections.get('simulation') as Playback['value'] | undefined
  sections.delete('simulation')
  return defineWorld({
    version: 1,
    name,
    ...Object.fromEntries(sections),
    ...(nodes.length || bindings.length || inputs || options
      ? { simulation: { ...options, game: nodes.build(), bindings, ...(inputs && { inputs }) } }
      : {}),
  })
}
export const worldResult = (name: string, ...parts: ResultPart<WorldPart>[]) =>
  withParts(parts, (items) => world(name, items),'game')
