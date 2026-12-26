/** The same lamps while every pixel looks at all of them. */
import type { RenderScene } from '../../src/host'
import { remove, render } from '../../src/index'
import base from './lighting-lamps.scene'

export default {
  ...base,
  document: render.define('lighting.lampsAll', base.document, remove('lighting.clusters', 'feature')),
} satisfies RenderScene
