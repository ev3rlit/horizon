import * as T from 'three/webgpu'
import { texture, uniform, uv } from 'three/tsl'
import { mipBytes } from '../../../packages/engine/src/texture-budget'
import { scanImages } from '../virtual/scan-images'
import { scanResidency, type ScanTier } from '../virtual/scan-residency'
import type { ScanDemand } from '../virtual/scan-budget'

// Base maps stay bound while detail streams. Distinct stand-ins prevent
// TSL from merging the independently switchable high and low bindings.
export function coastDetail(key: string, urls: string[], side: number, gpu?: T.WebGPURenderer) {
  const sizes = [side, side, 1024]
  const bytes = sizes.reduce((sum, size) => sum + mipBytes(size), 0)
  const empty = urls.map((_, i) => {
    const map = new T.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1)
    if (i === 0) map.colorSpace = T.SRGBColorSpace
    map.minFilter = T.LinearMipmapLinearFilter
    map.magFilter = T.LinearFilter
    map.generateMipmaps = true
    map.anisotropy = 4
    map.needsUpdate = true
    return map
  })
  const [color, normal, arm] = empty.map((map) => texture(map, uv()))
  const weight = uniform(0)
  let wake = () => {}
  const stream = scanResidency<T.Texture[]>(
    (set, signal) =>
      set === 'original'
        ? scanImages(urls, sizes, signal, gpu)
        : { value: empty, ready: Promise.resolve(), dispose() {} },
    (tier, get, fade) => {
      const maps = tier === 'original' || fade?.to === 'original' ? get('original') : empty
      color.value = maps[0]
      normal.value = maps[1]
      arm.value = maps[2]
      weight.value = tier === 'original' ? 1 - (fade?.weight ?? 0) : (fade?.weight ?? 0)
    },
    () => wake(),
    true,
  )
  let demand: ScanTier = 'off'
  let projected = 0
  return {
    color,
    normal,
    arm,
    weight,
    stream,
    request(visible: number, ahead: number, soon: number, invalidate: () => void): ScanDemand {
      wake = invalidate
      projected = visible
      // A 256px base is sufficient for small projections. Different enter
      // and leave thresholds avoid churn at the edge of the footprint.
      const tier = (pixels: number): ScanTier =>
        pixels >= (demand === 'original' ? 160 : 210) ? 'original' : 'far'
      demand = visible ? tier(visible) : 'off'
      const next = tier(soon)
      return {
        key,
        bytes,
        stream,
        tier: demand,
        fallback: 'far',
        priority: Math.max(visible, ahead * 0.75),
        forecast:
          visible && ahead ? { soon: next, ahead: next !== demand ? next : tier(ahead) } : undefined,
      }
    },
    get stats() {
      return { ...stream.stats, demand, projected, high: weight.value, bytes }
    },
    dispose() {
      stream.dispose()
      empty.forEach((m) => m.dispose())
    },
  }
}
