/**
 * Declare components: numbers, structs, derived values, and ready-made ones such as health, mana,
 * position and velocity.
 * @module
 */
import { component, compose } from '../composition/dsl.js'
import * as properties from '../composition/properties.js'
import * as dsl from '../composition/dsl.js'
import * as structure from '../composition/structure.js'
import type { Bounds, Component, ValueType } from '../composition/schema.js'
import { builder, data } from './data.js'
export const values = builder(dsl.values)
export const ref = builder(dsl.ref)
export const derive = builder(dsl.derive)
export const attach = builder(structure.attach)
export const detach = builder(structure.detach)
export const numeric = builder(properties.numeric)
export const property = builder(properties.property)
export const struct = builder(properties.struct)

export function define(
  id: string,
  initial: number,
  bounds?: Bounds,
): Extract<Component, { kind: 'component' }>
export function define(id: string, schema: ValueType): Extract<Component, { kind: 'data' }>
export function define(id: string, initial: number | ValueType, bounds?: Bounds) {
  return data(typeof initial === 'number' ? component(id, initial, bounds) : component(id, initial))
}
export const health = (initial: number) => define('health', initial)
export const mana = (initial: number) => define('mana', initial)
export const movementSpeed = (initial: number) => define('movementSpeed', initial)
export const defense = (initial: number) => define('defense', initial)
export const value = (initial: number) => define('value', initial)

// A type is shared across entities. Its initial coordinates belong to the
// placement, so two positions with different coordinates have the same type.
const xyz = struct(...['x', 'y', 'z'].map((axis) => property(axis, { type: 'number', default: 0 })))
export function vector(id: string, x: number, y: number, z: number) {
  return compose(define(id, xyz), values(id, { x, y, z }))
}
export const position = (x: number, y: number, z: number) => vector('position', x, y, z)
export const velocity = (x: number, y: number, z: number) => vector('velocity', x, y, z)
export const rotation = (x: number, y: number, z: number) => vector('rotation', x, y, z)
