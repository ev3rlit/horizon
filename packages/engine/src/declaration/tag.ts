/**
 * Mark entities with yes-or-no states such as stunned, and test or change them in rules.
 * @module
 */
import * as dsl from '../composition/dsl.js'
import { id } from '../identifier.js'
import { data } from './data.js'

// Local presence is a bounded component. A false initial tag is explicit,
// so a misspelled tag in a condition remains a link error.
const key = (name: string) => id.parse('tag_' + id.parse(name))
export const define = (name: string, present = false) =>
  data(dsl.component(key(name), Number(present), dsl.bounds(0, 1)))
export const add = (name: string) => define(name, true)
export const has = (name: string) => data(dsl.above(dsl.ref(key(name)), 0))
export const set = (name: string, present: boolean) => data(dsl.set(key(name), Number(present)))
export const remove = (name: string) => set(name, false)
