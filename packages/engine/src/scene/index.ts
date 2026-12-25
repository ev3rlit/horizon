/**
 * Declare what to draw: nodes, cameras, lights, models and materials driven by game signals.
 * Rendering is left to an adapter.
 * @module
 */
export { compose, defineFeature } from '../composition/dsl.js'
export * from './schema.js'
export * from './compile.js'
export * from './state.js'
export * from './shader.js'
export { define, ref, place, load, unload, post, type Definition } from '../declaration/scene.js'
