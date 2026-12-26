/** A picture of two halves that becomes brighter, and later is cut to a darker one. */
import { autoExposure, toneMapping } from '../../src/features'
import { extent, feature, lifetime, pass, read, texture, wgsl, write } from '../../src/index'
import { emptyWorld } from './lighting-numbers.scene'
import { picture, postScene } from './post.kit'

export const options = { low: 0.25, high: 0.75, brighten: 3, darken: 1, compensation: 0.5 }
/** log2 of cd/m^2 of the left half; the right half has two stops more, and a strip is black. */
export const lightAt = (frame: number) => (frame < 4 ? 3 : frame < 20 ? 8 : 1)
export const cutAt = 20
export const frames = 40
const record = feature(
  'test.record',
  { category: 'debug', description: 'Keeps the exposure of every frame.' },
  texture('test.record', {
    format: 'rgba32float',
    size: extent.fixed(frames, 1),
    lifetime: lifetime.persistent(),
  }),
  pass.image('test.record', {
    effect: true,
    reads: [read('test.record', { as: 'old' }), read('exposure.state', { as: 'state' })],
    writes: [write('test.record', { as: 'all', mode: 'modify' })],
    program: wgsl`
      fn kernel(id: vec3u) -> Out {
        if (id.x != view.frame % ${frames}u) { return Out(textureLoad(old, vec2i(id.xy), 0)); }
        return Out(textureLoad(state, vec2i(0), 0));
      }
    `,
  }),
)
export default postScene(
  'post.exposure',
  [320, 180],
  [
    picture(`
      if (uv.y < 0.05) { return vec3f(0.0); }
      return vec3f(exp2(u.light + select(0.0, 2.0, uv.x > 0.5)));
    `),
    autoExposure(options),
    toneMapping(),
    record,
  ],
  {
    at: (frame) => ({
      world: { ...emptyWorld, revision: frame + 1, environment: { 'test.light': lightAt(frame) } },
      cut: frame === cutAt,
    }),
  },
)
