import { z } from 'zod'
import { within } from './node'
import { fail } from '../../ir/fault'

export const bands = [650, 550, 430] as const
const point = z
  .tuple([z.number().min(100).max(1e5), z.number().min(1e-4).max(100), z.number().min(0).max(100)])
  .readonly()
export const spectrumSchema = z
  .strictObject({
    kind: z.enum(['conductor', 'dielectric']),
    points: z.array(point).min(2).max(1024).readonly(),
  })
  .refine(
    (t) =>
      t.points[0][0] <= 430 &&
      t.points.at(-1)![0] >= 650 &&
      t.points.every(
        ([w, , k], i) => (!i || w > t.points[i - 1][0]) && (t.kind !== 'conductor' || k > 0),
      ),
    'Expected ascending [wavelength in nm, n, k] over all three transport bands.',
  )
  .readonly()
/** Samples of the complex refractive index. Dielectrics attenuate inside a volume,
 * while an opaque conductor absorbs the unreflected fraction at the interface. */
export type MaterialIndexSpectrum = z.output<typeof spectrumSchema>
export function indexAt(t: MaterialIndexSpectrum, wavelengthNm: number) {
  const a = t.points
  within(wavelengthNm, 'wavelengthNm', a[0][0], a.at(-1)![0])
  let l = 0,
    h = a.length - 1
  while (l + 1 < h) {
    const m = (l + h) >> 1
    if (a[m][0] <= wavelengthNm) l = m
    else h = m
  }
  const x = a[l],
    y = a[h],
    v = (wavelengthNm - x[0]) / (y[0] - x[0])
  const n = x[1] + (y[1] - x[1]) * v,
    k = x[2] + (y[2] - x[2]) * v
  return {
    ior: n,
    extinction: t.kind === 'conductor' ? k : 0,
    absorptionPerM: t.kind === 'dielectric' ? (4e9 * Math.PI * k) / wavelengthNm : 0,
  }
}
/** Build the portable RGB projection and retain the table for spectral queries. */
export function materialOpticalMedium(input: MaterialIndexSpectrum) {
  const spectrum = spectrumSchema.parse(input)
  const triple = (key: 'ior' | 'extinction' | 'absorptionPerM') =>
    bands.map((w) => indexAt(spectrum, w)[key]) as [number, number, number]
  return {
    spectrum,
    ior: triple('ior'),
    ...(spectrum.kind === 'conductor'
      ? { extinction: triple('extinction') }
      : { absorptionPerM: triple('absorptionPerM') }),
  }
}
export function bandValue(values: readonly number[] | undefined, wavelengthNm: number) {
  if (!values) return 0
  if (values[0] === values[1] && values[1] === values[2]) return values[0]
  if (wavelengthNm < 430 || wavelengthNm > 650)
    return fail(
      'material.domain',
      ['wavelengthNm'],
      'No extrapolation of three-channel optical inputs.',
      {},
      'validation',
    )
  const i = wavelengthNm <= 550 ? 2 : 1,
    t = (wavelengthNm - bands[i]) / (bands[i - 1] - bands[i])
  return values[i] * (1 - t) + values[i - 1] * t
}
