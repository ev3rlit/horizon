import { browserTest as run } from '../../../tests/browser.mjs'

// Demo pages need the Studio configuration: React, WebGPU Three.js and height grids.
export const browserTest = (callback, plugins, root, extraArgs) =>
  run(callback, plugins, root, extraArgs, 'examples/studio/vite.config.ts')
