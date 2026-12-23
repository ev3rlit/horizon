import type { EventValue } from '../composition/schema.js'
import type { WorldRef } from './schema.js'
import { game, type GamePart, type Part } from '../composition/dsl.js'
import { freeze } from '../declarations.js'
import { check, data, invalid } from './data.js'
import { sceneSchema, type Scene } from './schema.js'
export type { Scene as Definition } from './schema.js'

export function define(id: string, ...parts: Part<GamePart>[]): Scene {
  check(parts)
  return freeze(sceneSchema.parse({ kind: 'scene', id, game: game(...parts) }))
}
export const ref = (id: string) => data({ kind: 'ref', target: 'scene', id })
export function place(scene: string | ReturnType<typeof ref>, id: string) {
  check(scene)
  if (typeof scene !== 'string' && (scene.kind !== 'ref' || scene.target !== 'scene'))
    invalid('reference', ['scene'])
  return data({ kind: 'scene.place', scene: typeof scene === 'string' ? scene : scene.id, id })
}

// A placement ID is local to one world. Loading uses a definition reference,
// while subsequent input and unload operations address that specific copy.
export const load = (target: WorldRef, placement: ReturnType<typeof place>) =>
  data({ kind: 'operation', op: 'scene.load', target, placement })
export const unload = (target: WorldRef, placement: string, generation?: number) =>
  data({
    kind: 'operation',
    op: 'scene.unload',
    target,
    placement,
    ...(generation !== undefined && { generation }),
  })
export const post = (
  target: WorldRef,
  placement: string,
  event: string,
  value: EventValue = 1,
  generation?: number,
) =>
  data({
    kind: 'operation',
    op: 'scene.post',
    target,
    placement,
    event,
    value,
    ...(generation !== undefined && { generation }),
  })
