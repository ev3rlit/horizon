/** Tone curves and colour spaces from their published formulas, in 64 bits. */
export type Rgb = readonly [number, number, number]
type Matrix = readonly [Rgb, Rgb, Rgb]
const apply = (m: Matrix, v: Rgb) =>
  m.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]) as unknown as Rgb
const each = (c: Rgb, run: (v: number) => number) => c.map(run) as unknown as Rgb
const clamp = (v: number) => Math.min(Math.max(v, 0), 1)

const primaries = (red: Rgb, green: Rgb, blue: Rgb): Matrix =>
  [0, 1, 2].map((i) => [red[i], green[i], blue[i]]) as unknown as Matrix
/** Sobotka's AgX with the matrices and the polynomial of Blender and three.js. */
export function agx(color: Rgb): Rgb {
  const wide = apply(
    primaries([0.6274, 0.0691, 0.0164], [0.3293, 0.9195, 0.088], [0.0433, 0.0113, 0.8956]),
    color,
  )
  const inset = apply(
    primaries(
      [0.856627153315983, 0.137318972929847, 0.11189821299995],
      [0.0951212405381588, 0.761241990602591, 0.0767994186031903],
      [0.0482516061458583, 0.101439036467562, 0.811302368396859],
    ),
    wide,
  )
  const curved = each(inset, (v) => {
    const x = clamp((Math.log2(Math.max(v, 1e-10)) + 12.47393) / 16.499999)
    return [-0.00232, 0.1191, 0.4298, -6.868, 31.96, -40.14, 15.5].reduce((s, k, i) => s + k * x ** i, 0)
  })
  const outset = apply(
    primaries(
      [1.1271005818144368, -0.1413297634984383, -0.14132976349843826],
      [-0.11060664309660323, 1.157823702216272, -0.11060664309660294],
      [-0.016493938717834573, -0.016493938717834257, 1.2519364065950405],
    ),
    curved,
  )
  const back = primaries(
    [1.6605, -0.1246, -0.0182],
    [-0.5876, 1.1329, -0.1006],
    [-0.0728, -0.0083, 1.1187],
  )
  return each(
    apply(
      back,
      each(outset, (v) => Math.max(v, 0) ** 2.2),
    ),
    clamp,
  )
}
/** Stephen Hill's fit of the ACES RRT and ODT, as printed in BakingLab. */
export function aces(color: Rgb): Rgb {
  const inward: Matrix = [
    [0.59719, 0.35458, 0.04823],
    [0.076, 0.90834, 0.01566],
    [0.0284, 0.13383, 0.83777],
  ]
  const outward: Matrix = [
    [1.60475, -0.53108, -0.07367],
    [-0.10208, 1.10813, -0.00605],
    [-0.00327, -0.07276, 1.07602],
  ]
  const fitted = each(
    apply(
      inward,
      each(color, (v) => v / 0.6),
    ),
    (v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081),
  )
  return each(apply(outward, fitted), clamp)
}
/** Khronos PBR Neutral, as in its specification. */
export function neutral(color: Rgb): Rgb {
  const x = Math.min(...color)
  const offset = x < 0.08 ? x - 6.25 * x * x : 0.04
  const c = each(color, (v) => v - offset)
  const peak = Math.max(...c)
  if (peak < 0.76) return c
  const next = 1 - 0.24 ** 2 / (peak + 0.24 - 0.76)
  const g = 1 / (0.15 * (peak - next) + 1)
  return each(c, (v) => (v * next * g) / peak + next * (1 - g))
}
export const encode = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)

/** Linear sRGB of a black body, from Planck's law and the fit of the CIE 1931 observer by Wyman et
 * al. 2013. Scaled to a green of 1. */
export function blackBody(kelvin: number): Rgb {
  const lobe = (x: number, m: number, a: number, b: number) =>
    Math.exp(-0.5 * ((x - m) * (x < m ? a : b)) ** 2)
  let sum: Rgb = [0, 0, 0]
  for (let nm = 380; nm <= 780; nm += 1) {
    const light = 1 / nm ** 5 / (Math.exp(1.4387769e7 / (nm * kelvin)) - 1)
    const x =
      1.056 * lobe(nm, 599.8, 0.0264, 0.0323) +
      0.362 * lobe(nm, 442, 0.0624, 0.0374) -
      0.065 * lobe(nm, 501.1, 0.049, 0.0382)
    const y = 0.821 * lobe(nm, 568.8, 0.0213, 0.0247) + 0.286 * lobe(nm, 530.9, 0.0613, 0.0322)
    const z = 1.217 * lobe(nm, 437, 0.0845, 0.0278) + 0.681 * lobe(nm, 459, 0.0385, 0.0725)
    sum = [sum[0] + x * light, sum[1] + y * light, sum[2] + z * light]
  }
  const rgb = apply(
    [
      [3.2409699, -1.5373832, -0.4986108],
      [-0.9692436, 1.8759675, 0.0415551],
      [0.0556301, -0.203977, 1.0569715],
    ],
    sum,
  )
  return each(rgb, (v) => v / rgb[1])
}
