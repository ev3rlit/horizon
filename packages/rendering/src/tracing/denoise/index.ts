import { fail } from '../../ir/fault'
import type { Device, RawFilm } from '../types'
import { gpuSpatial } from './gpu'
import { spatial } from './spatial'
import { prepare, type History, type Restoration } from './temporal'
export type { History, Restoration }

function finish(raw: RawFilm, layers: Pick<RawFilm, 'direct' | 'indirect'>, history?: History) {
  // Neither the raw path means nor the next temporal history may be aliased
  // by a caller editing the current presentation.
  const direct =
    layers.direct === raw.direct || layers.direct === history?.direct
      ? layers.direct.slice()
      : layers.direct
  const indirect =
    layers.indirect === raw.indirect || layers.indirect === history?.indirect
      ? layers.indirect.slice()
      : layers.indirect
  const radiance = new Float32Array(direct.length)
  for (let i = 0; i < direct.length; i++) {
    radiance[i] = raw.emission[i] + direct[i] + indirect[i]
    if (!Number.isFinite(radiance[i]))
      fail('trace.guide', ['output', 'radiance', i], 'Nonfinite restored channel')
  }
  return { direct, indirect, radiance, history }
}

// When the camera and all signals are frozen, each independent spatial estimate
// contributes once. Refiltering a reprojected mean would change the expected
// luminance of sparse highlights as the variance shrinks. Keep motion history
// in the unfiltered domain, so returning to motion never filters old pixels twice.
function reconstruct(raw: RawFilm, options: Restoration) {
  const { history, ...temporal } = prepare(raw, options)
  const { iterations } = options
  if (!options.stationary || !history || !iterations)
    return {
      initial: temporal,
      resolve: (layers: Pick<RawFilm, 'direct' | 'indirect'>) => finish(raw, layers, history),
    }
  const initial = prepare(raw, { iterations })
  const prev = options.history?.resolved
  const resolve = (layers: Pick<RawFilm, 'direct' | 'indirect'>) => {
    const direct = layers.direct.slice(),
      indirect = layers.indirect.slice()
    const age = new Uint8Array(history.length.length).fill(1)
    if (prev?.iterations === iterations && prev.age.length === age.length) {
      for (let i = 0; i < age.length; i++) {
        const h = (age[i] = Math.min(history.length[i], prev.age[i] + 1))
        if (h <= 1) continue
        for (let j = i * 3; j < i * 3 + 3; j++) {
          direct[j] = prev.direct[j] + (direct[j] - prev.direct[j]) / h
          indirect[j] = prev.indirect[j] + (indirect[j] - prev.indirect[j]) / h
        }
      }
    }
    history.resolved = { direct: direct.slice(), indirect: indirect.slice(), age, iterations }
    return finish(raw, { direct, indirect }, history)
  }
  return { initial, resolve }
}

/** Deterministic reference. Omitting a role disables it. No ray or film mutation. */
export function restore(raw: RawFilm, options: Restoration = {}) {
  const { initial, resolve } = reconstruct(raw, options)
  let layers = initial
  for (let level = 0; level < (options.iterations ?? 0); level++)
    layers = spatial(raw, layers, 1 << level)
  return resolve(layers)
}

export { reconstruction } from './pass'

/** Current-frame re-projection and variance estimates feed the same image passes
 * for either device. Read back only the two final layers for this host output. */
export async function restoreGpu(raw: RawFilm, options: Restoration, device: Device) {
  const { initial, resolve } = reconstruct(raw, options)
  const layers = options.iterations
    ? await gpuSpatial(raw, initial, device, options.iterations)
    : initial
  return resolve(layers)
}
