/** Versioned animation primitives for statically linked declarations. @module */
import { primitive } from '../composition/algebra-core.js'
import { standardIds } from '../composition/algebra-ids.js'
import { prepareTrack, trackSchema } from '../animation/track.js'
import { prepareBlendChannel, blendChannelSchema } from '../animation/blend.js'
import { attempt } from '../result.js'

export const sample = primitive({
  id: standardIds.animation.sample,
  version: 1,
  parameters: ['time'],
  options: trackSchema,
  failures: [{ code: 'animation.time', kind: 'rejection' }],
  bind: (options) => attempt(() => prepareTrack(options).sample, 'compile', 'animation.invalid'),
})
export const blend = primitive({
  id: standardIds.animation.blend,
  version: 1,
  parameters: ['time', 'driver'],
  options: blendChannelSchema,
  failures: [{ code: 'animation.time', kind: 'rejection' }],
  bind: (options) => attempt(() => prepareBlendChannel(options).sample, 'compile', 'animation.invalid'),
})
