/**
 * Define worlds for runtime, create instances of them, and pause, step, configure or inspect a
 * running instance.
 * @module
 */
import { z } from 'zod'
import { gameFragments } from '../composition/assembly.js'
import type { GamePart, Part } from '../composition/dsl.js'
import { freeze } from '../declarations.js'
import { deriveWorld, type WorldDefinition } from '../worlds/definition.js'
import { check, data, invalid } from './data.js'
import type { Policy } from './clock.js'
import type { place } from './scene.js'
import type { seed } from './random.js'
import {
  clockEditSchema,
  stateSchema,
  placementSchema,
  worldSchema,
  instanceSchema,
  configureSchema,
  type Instance,
  type World,
  type WorldRef,
  type Configure,
} from './schema.js'
export type { World as Definition, Instance, WorldRef as Ref, Configure } from './schema.js'

export const ref = (id: string, generation?: number): WorldRef =>
  data({ kind: 'ref', target: 'world', id, ...(generation !== undefined && { generation }) })
export const running = () => Object.freeze({ kind: 'state', value: 'running' } as const)
export const paused = () => Object.freeze({ kind: 'state', value: 'paused' } as const)
type Managed = Policy | ReturnType<typeof running | typeof paused>
type Option = Managed | ReturnType<typeof seed>
type PartOfWorld = GamePart | Policy | ReturnType<typeof place>

const option = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('clock'), value: clockEditSchema }),
  z.strictObject({ kind: z.literal('state'), value: stateSchema }),
  z.strictObject({ kind: z.literal('seed'), value: z.uint32() }),
])
function options(parts: Option[]) {
  const result: Pick<Instance, 'clock' | 'state' | 'seed'> = {}
  for (const [i, part] of parts.entries()) {
    const item = option.parse(part)
    if (item.kind === 'clock') {
      const policy = (result.clock ??= {})
      for (const key of Object.keys(item.value)) {
        if (Object.hasOwn(policy, key)) invalid('duplicate', ['parts', i, 'clock', key])
      }
      Object.assign(policy, item.value)
    } else if (item.kind === 'state' || item.kind === 'seed') {
      if (Object.hasOwn(result, item.kind)) invalid('duplicate', ['parts', i, item.kind])
      if (item.kind === 'state') result.state = item.value
      else result.seed = item.value
    } else invalid('part', ['parts', i])
  }
  return result
}
export function instance(id: string, definition: string, ...parts: Part<Option>[]): Instance {
  check(parts)
  return freeze(
    instanceSchema.parse({ kind: 'world.instance', id, definition, ...options(parts.flat()) }),
  )
}
export function configure(target: WorldRef, ...parts: Part<Managed>[]): Configure {
  check([target, parts])
  const selected = options(parts.flat())
  if (!selected.state && !Object.keys(selected.clock ?? {}).length) invalid('empty', ['parts'])
  return freeze(configureSchema.parse({ kind: 'world.configure', target, ...selected }))
}
export function define(id: string, ...parts: Part<PartOfWorld>[]): World {
  check(parts)
  const fragments = gameFragments(),
    scenes: { id: string; scene: string }[] = [],
    policies: Policy[] = []
  for (const [i, part] of parts.flat().entries()) {
    if ('kind' in part && part.kind === 'scene.place') {
      const { id, scene } = placementSchema.parse(part)
      scenes.push({ id, scene })
    } else if ('kind' in part && part.kind === 'clock') policies.push(part)
    else fragments.add(i, part)
  }
  return freeze(
    worldSchema.parse({ kind: 'world', id, game: fragments.build(), scenes, ...options(policies) }),
  )
}
export function derive(
  id: string,
  base: World,
  changes: Pick<WorldDefinition, 'clock' | 'execution'> = {},
): World {
  check([base, changes])
  const { kind, ...definition } = base
  return freeze({ kind, ...deriveWorld(definition, id, changes) })
}
export const start = (target: WorldRef) => data({ kind: 'operation', op: 'world.start', target })
export const pause = (target: WorldRef) => data({ kind: 'operation', op: 'world.pause', target })
export const resume = (target: WorldRef) => data({ kind: 'operation', op: 'world.resume', target })
export const stop = (target: WorldRef) => data({ kind: 'operation', op: 'world.stop', target })
export const dispose = (target: WorldRef) => data({ kind: 'operation', op: 'world.dispose', target })
export const step = (target: WorldRef, count = 1) =>
  data({ kind: 'operation', op: 'world.step', target, count })
export const inspect = (target: WorldRef) => data({ kind: 'query', op: 'world.inspect', target })
export const metrics = (target: WorldRef, processor?: string) =>
  data({ kind: 'query', op: 'world.metrics', target, ...(processor !== undefined && { processor }) })
export const trace = (target: WorldRef) => data({ kind: 'query', op: 'world.trace', target })
export const profile = (target: WorldRef) => data({ kind: 'query', op: 'world.profile', target })
export const graph = (target: WorldRef) => data({ kind: 'query', op: 'world.graph', target })
