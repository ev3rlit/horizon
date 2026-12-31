/** Only the visibility provider changes. All capture inputs and receiver rays stay identical. */
import { render } from '../../src/index'
import * as lighting from '../../src/lighting/policy'
import type { RenderScene } from '../../src/host'
import scene from './projection.scene'

export default {
  ...scene,
  document: render.define(
    scene.document.id,
    scene.document,
    render.override(lighting.visibility({ mode: 'distance' })),
  ),
} satisfies RenderScene
