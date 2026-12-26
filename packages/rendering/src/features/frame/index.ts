import { defineFeature, parameter } from '../../ir/feature'
import { frameModules } from './modules'
import { frameTextures } from './resources'

export { gbufferWrites } from './resources'

/** Declares the textures that features share, with their stages, and the shader modules that say
 * what they hold. It has no passes, so a texture that nobody uses costs nothing. */
export const frame = defineFeature({
  id: 'frame',
  category: 'frame',
  description: 'Depth, G-buffer, scene colour and display colour that all features meet in.',
  parameters: {
    depthHistory: parameter.integer(0, 'Earlier frames of scene.depth that stay readable.', {
      minimum: 0,
      maximum: 4,
    }),
    resolvedHistory: parameter.integer(0, 'Earlier frames of scene.resolved that stay readable.', {
      minimum: 0,
      maximum: 4,
    }),
  },
  build: ({ depthHistory, resolvedHistory }) => [
    frameTextures({ depth: depthHistory, resolved: resolvedHistory }),
    frameModules,
  ],
})
