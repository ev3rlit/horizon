/**
 * Read, compare, set, add to and subtract from a component by its name.
 * @module
 */
import * as dsl from '../composition/dsl.js'
import type { Expression, Location } from '../composition/schema.js'
import { qualifiedId } from '../identifier.js'
import { data } from './data.js'

export { define } from './component.js'
const path = qualifiedId(0)
/** Local name or an explicit entity.component[.field] path. For a field on a
 * local struct use component.ref('position', ['x']) to avoid ambiguity. */
export function ref(name: string) {
  const [head, component, ...fields] = path.parse(name).split('.')
  return data(component ? dsl.ref(head, component, ...fields) : dsl.ref(head))
}
const at = (target: string | Location) => (typeof target === 'string' ? ref(target) : target)
export const above = (target: string | Location, value: Expression) => data(dsl.above(at(target), value))
export const atLeast = (target: string | Location, value: Expression) =>
  data(dsl.atLeast(at(target), value))
export const atMost = (target: string | Location, value: Expression) =>
  data(dsl.not(dsl.above(at(target), value)))
export const set = (target: string | Location, value: Expression) => data(dsl.set(at(target), value))
export const add = (target: string | Location, value: Expression) =>
  data(dsl.increment(at(target), value))
export const subtract = (target: string | Location, value: Expression) =>
  add(target, dsl.multiply(-1, value))
