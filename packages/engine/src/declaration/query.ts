/**
 * Select entities by components, and ask a runtime session for its state, declaration or
 * statistics.
 * @module
 */
import * as dsl from '../composition/dsl.js'
import { builder } from './data.js'
export const select = builder(dsl.query)
export const refine = builder(dsl.refine)

export const observe = () => Object.freeze({ kind: 'query', op: 'runtime.observe' } as const)
export const declaration = () => Object.freeze({ kind: 'query', op: 'runtime.declaration' } as const)
export const stats = () => Object.freeze({ kind: 'query', op: 'runtime.stats' } as const)
