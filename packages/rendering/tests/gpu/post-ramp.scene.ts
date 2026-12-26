/** Colours of many hues over 14 stops. */
import { toneMapping } from '../../src/features'
import { picture, postScene } from './post.kit'

export const ramp = picture(`
  let hue = uv.y * 6.2831853;
  let color = 0.55 + 0.45 * cos(vec3f(hue, hue + 2.1, hue + 4.2));
  return color * exp2(mix(-9.0, 5.0, uv.x)) / view.exposure;
`)
export const size = [256, 128] as const
export default postScene('post.ramp', size, [ramp, toneMapping({ dither: false })])
