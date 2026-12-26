/** A flat colour between two steps of 8 bits, and a table that swaps channels. */
import { colorLut, colorLutHost, parseCubeLut, toneMapping } from '../../src/features'
import { render } from '../../src/index'
import { picture, postScene } from './post.kit'

export const width = 33
const line = (i: number) => {
  const [r, g, b] = [i % width, Math.floor(i / width) % width, Math.floor(i / width ** 2)]
  return [b, r, 0.5 * g].map((v) => (v / (width - 1)).toFixed(6)).join(' ')
}
const lut = parseCubeLut(
  [
    `TITLE "turned"`,
    `LUT_3D_SIZE ${width}`,
    ...Array.from({ length: width ** 3 }, (_, i) => line(i)),
  ].join('\n'),
)
export const tones = [0.3005, 0.5, 0.7] as const
/** The curve does nothing, so that the numbers stay easy to follow. */
const straight = render.module('test.straight', {
  description: 'No curve.',
  fills: 'tone.curve',
  code: `fn tone_curve(color: vec3f) -> vec3f {
  return select(pow((color + 0.055) / 1.055, vec3f(2.4)), color / 12.92, color <= vec3f(0.04045));
}
`,
})
export default postScene(
  'post.lut',
  [128, 128],
  [
    picture(`return vec3f(${tones.join(', ')}) / view.exposure;`),
    render.extend(toneMapping(), straight),
    colorLut({ size: width }),
  ],
  { modules: [colorLutHost(() => lut)] },
)
