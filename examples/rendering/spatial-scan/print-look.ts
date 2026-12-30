import { displayFilm, type Film, type FilmDisplay } from '@everlight/rendering/offline'

export type PrintLook = Readonly<{
  version: 1
  pivot: number
  toe: number
  contrast: number
  redToBlue: number
  gain: number
  knee: number
  tint: readonly [number, number, number]
  bloom: number
}>

/** Optional viewing print. No light transport, geometry, mask IDs or screen coordinates. */
export const amberPrint: PrintLook = Object.freeze({
  version: 1,
  pivot: 1024,
  toe: 110,
  contrast: 1.48,
  redToBlue: 2.15,
  gain: 15,
  knee: 440,
  tint: Object.freeze([1, 0.57, 0.238] as const),
  bloom: 0.085,
})

type Layers = Pick<Film, 'width' | 'height' | 'radiance' | 'emission'> & Partial<Pick<Film, 'depth'>>

/** Viewing choices for inspecting foreground separation. No medium is added to the transport. */
export const hazeAt = (shot: 0 | 1): NonNullable<FilmDisplay['haze']> =>
  shot === 0
    ? { extinctionPerM: 0.0018, radiance: [360, 410, 460] }
    : { extinctionPerM: 0.0012, radiance: [1850, 1350, 900] }

/** A change to this look can be evaluated on an existing linear master.
 * The emission pass includes sky. Isolate warm highlights by their excess red
 * above a blue-dependent threshold and roll them off before the shared AgX curve. */
export function printLook(
  film: Layers,
  exposure: number,
  look = amberPrint,
  haze?: FilmDisplay['haze'],
) {
  const { radiance, emission, width, height } = film
  const { pivot, toe, contrast, redToBlue, gain, knee, tint, bloom } = look
  const scale = tint[0] - redToBlue * tint[2]
  if (
    emission.length !== radiance.length ||
    look.version !== 1 ||
    ![...tint, pivot, toe, knee, gain, redToBlue, contrast].every(Number.isFinite) ||
    !(scale > 0 && toe > 0 && pivot > 0 && knee > 0 && gain >= 0 && contrast > 0)
  )
    throw RangeError('Invalid print settings or channel lengths')
  const developed = new Float64Array(radiance.length)
  for (let j = 0; j < radiance.length; j += 3) {
    const key = Math.max(0, (emission[j] - redToBlue * emission[j + 2]) / scale)
    const signal = (gain * key) / (1 + key / knee)
    const y = 0.2126 * radiance[j] + 0.7152 * radiance[j + 1] + 0.0722 * radiance[j + 2]
    const weight = ((Math.max(0, y) + toe) / (pivot + toe)) ** (contrast - 1)
    for (let c = 0; c < 3; c++)
      developed[j + c] = Math.max(0, radiance[j + c] * weight + tint[c] * signal)
  }
  return displayFilm({ width, height, radiance: developed, depth: film.depth }, exposure, {
    bloom,
    haze,
  })
}
