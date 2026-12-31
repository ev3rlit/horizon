/**
 * The whole engine under one import: everything in core, plus namespaces such as runtime, world,
 * entity, component, event and scene for projects with several worlds.
 * @module
 */
// Keep the installed root callable for existing games. Attach names to fresh
// forwarding functions, never to a shared DSL export or the runtime itself.
import * as legacy from './composition/index.js'
import * as worlds from './declaration/world.js'
import * as entities from './declaration/entity.js'
import * as components from './declaration/component.js'
import * as events from './declaration/event.js'
import * as systems from './declaration/system.js'
import * as queries from './declaration/query.js'
import * as fields from './field/index.js'
import type { Length } from './space.js'
import type { Unit } from './units/index.js'

export * from './index.js'
export * as input from './input/index.js'
export * as device from './device/index.js'
export * as pattern from './pattern/index.js'
export * as feedback from './feedback/index.js'
export * as runtime from './declaration/index.js'
export * as clock from './declaration/clock.js'
export * as random from './declaration/random.js'
export * as scene from './scene/index.js'
export * as snapshot from './declaration/snapshot.js'
export const world = Object.freeze(Object.assign(legacy.world.bind(null), worlds))
// Object.assign forwards value exports only. Preserve the same type names for
// both import forms without emitting an additional namespace object.
export declare namespace world {
  type Definition = worlds.Definition
  type Instance = worlds.Instance
  type Ref = worlds.Ref
  type Configure = worlds.Configure
}
export const entity = Object.freeze(Object.assign(legacy.entity.bind(null), entities))
export const component = Object.freeze(Object.assign(legacy.component.bind(null), components))
export const event = Object.freeze(Object.assign(legacy.event.bind(null), events))
export const system = Object.freeze(Object.assign(legacy.system.bind(null), systems))
export const query = Object.freeze(Object.assign(legacy.query.bind(null), queries))
// field(name, input) declares an event field. The spatial field module has
// the same public name, including generic coordinate and unit types.
export const field = Object.freeze(Object.assign(legacy.field.bind(null), fields))
export declare namespace field {
  type Space<Id extends string = string, U extends Length = Length> = fields.Space<Id, U>
  type Point<S extends Space = Space> = fields.Point<S>
  type Field<S extends Space = Space, U extends Unit = Unit> = fields.Field<S, U>
  type FieldPlan<S extends Space = Space, U extends Unit = Unit> = fields.FieldPlan<S, U>
  type FieldWindow = fields.FieldWindow
  type ElevationWindow = fields.ElevationWindow
  type Readings<U extends Unit = Unit> = fields.Readings<U>
  type Surface<S extends Space = Space> = fields.Surface<S>
  type SurfacePlan<S extends Space = Space> = fields.SurfacePlan<S>
  type SurfacePoint<S extends Space = Space> = fields.SurfacePoint<S>
  type SurfaceReadings<S extends Space = Space> = fields.SurfaceReadings<S>
}
export { compose, override, sequence, parallel } from './declaration/composition.js'
export * as ability from './declaration/ability.js'
export * as attribute from './declaration/attribute.js'
export * as tag from './declaration/tag.js'

// The same module backs each root namespace and the matching direct import.
// Node, worker and transport-specific adapters stay on explicit subpaths.
export * as ai from './ai/index.js'
export * as animation from './animation/index.js'
export * as audio from './audio/index.js'
export * as context from './context/index.js'
export * as domains from './domains/index.js'
export * as gameplay from './gameplay/index.js'
export * as hosting from './hosting/index.js'
export * as localization from './localization/index.js'
export * as metrics from './metrics/index.js'
export * as modeling from './modeling/index.js'
export * as network from './network/index.js'
export * as operation from './operation/index.js'
export * as persistence from './persistence/index.js'
export * as physics from './physics/index.js'
export * as plugins from './plugins/index.js'
export * as signals from './signals/index.js'
export * as streaming from './streaming/index.js'
export * as testing from './testing/index.js'
export * as ui from './ui/index.js'
export * as units from './units/index.js'
export * as vfx from './vfx/index.js'
