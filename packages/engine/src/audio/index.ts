/**
 * Music stems that follow game output, mixing buses, and audio graphs controlled by signals.
 * @module
 */
export * from './schema.js'
export * from './music.js'
export * from './soundtrack.js'
export type { Transition } from './envelope.js'

export { pcm, type PCM, type MixInto, type MixReport, type OverloadPolicy } from './pcm.js'

export * from './routing.js'
export * from './graph.js'
export type { ControlSlot, StagePlan } from './automation.js'

export * from './playback.js'
