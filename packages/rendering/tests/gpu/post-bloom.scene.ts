/** One pixel of light on an even ground. */
import { bloom, toneMapping } from '../../src/features'
import { picture, postScene } from './post.kit'

export const size = [512, 512] as const
export const [ground, spark] = [10, 60000] as const
export const share = 0.5
export default postScene('post.bloom', size, [
  picture(`return vec3f(select(${ground}.0, ${spark}.0, all(pixel == vec2u(256u, 256u))));`),
  // It reaches the border hardly, so that no light leaves the picture.
  bloom({ intensity: share, spread: 0.5, levels: 5, steady: false }),
  toneMapping(),
])
