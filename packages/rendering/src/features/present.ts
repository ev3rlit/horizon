import { pass } from '../ir/build'
import { defineFeature } from '../ir/feature'

/** Shows `display.color` on the canvas of the view. */
export const present = defineFeature({
  id: 'present',
  category: 'output',
  description: 'Shows the finished image on the canvas.',
  parameters: {},
  build: () => pass.present('present.show', { from: 'display.color' }),
})
