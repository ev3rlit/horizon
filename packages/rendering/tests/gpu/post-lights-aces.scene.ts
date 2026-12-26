/** The frame of `post-lights` through another tone curve. */
import { toneCurve, toneMapping } from '../../src/features'
import type { RenderScene } from '../../src/host'
import { extend, override, render } from '../../src/index'
import base from './post-lights.scene'

export default {
  ...base,
  document: render.define(
    'post.lights.aces',
    base.document,
    override(extend(toneMapping(), toneCurve.aces())),
  ),
} satisfies RenderScene
