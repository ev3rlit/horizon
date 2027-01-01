import { fail } from '../ir/fault'
import type { Medium } from '../representation/field'
import type { Vec3 } from './types'

/** Composite a +X orthographic field into a linear film before exposure or tone mapping.
 * The input spans the pinned block's YZ footprint, with optional distances from the entrance face.
 * The result is independent of the path accumulator and cannot mutate its checkpoint. */
export function transmit(
  film: {
    width: number
    height: number
    radiance: Float32Array | Float64Array
    depthM?: ArrayLike<number>
  },
  medium: Medium,
  source: Vec3 = [0, 0, 0],
) {
  const { width, height } = film
  if (
    film.radiance.length !== width * height * 3 ||
    source.length !== 3 ||
    source.some((v) => !(v >= 0 && Number.isFinite(v)))
  )
    fail('film.invalid', ['medium'], 'Expected linear RGB and one incident RGB triplet per pixel.')
  const transmission = medium.image(width, height, film.depthM)
  const radiance = new Float64Array(film.radiance.length)
  for (let i = 0; i < radiance.length; i++) {
    const t = transmission[Math.floor(i / 3)]
    const v = film.radiance[i] * t + source[i % 3] * (1 - t)
    if (!Number.isFinite(v)) fail('film.invalid', ['radiance', i], 'Invalid linear radiance.')
    radiance[i] = v
  }
  return { width, height, radiance, transmission, version: medium.version, band: medium.band }
}
