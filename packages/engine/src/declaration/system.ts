/**
 * Define rules that run for every entity with the given components.
 * @module
 */
import { system, matching as match, rule as named, type Part } from '../composition/dsl.js'
import type { Rule } from '../composition/schema.js'
import { builder, check, data } from './data.js'
export const matching = builder(match)
export const rule = builder(named)
export function define(id: string, query: string[], ...rules: Part<Rule>[]) {
  check([query, rules])
  return data(system(id, query, ...rules))
}
