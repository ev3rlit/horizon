import * as T from 'three/webgpu'
import { mix, smoothstep, texture, vec2, float } from 'three/tsl'
import type { Geometry } from '../engine/compile'

const size = 1024,
  span = 128
type Fields = Pick<Geometry, 'rocks' | 'plants'>
type Center = [number, number]

// A scalar footprint is the approximate fraction of blocked skylight.
// Accumulate in integer units with saturation for order-independent edits.
export function footprints(data: Fields, focus: Center) {
  const image = new Uint8Array(size * size)
  const scale = size / span
  function disk(x: number, z: number, radius: number, weight: number) {
    const cx = (x - focus[0]) * scale + (size - 1) / 2
    const cy = (z - focus[1]) * scale + (size - 1) / 2
    const r = Math.max(1.1, radius * scale)
    const left = Math.max(0, Math.ceil(cx - r)),
      right = Math.min(size - 1, Math.floor(cx + r))
    const top = Math.max(0, Math.ceil(cy - r)),
      bottom = Math.min(size - 1, Math.floor(cy + r))
    if (right < left || bottom < top) return
    const inv = 1 / (r * r)
    for (let y = top; y <= bottom; y++) {
      const h = 1 - (y - cy) * (y - cy) * inv
      let k = left + y * size
      for (let i = left; i <= right; i++, k++) {
        const d = h - (i - cx) * (i - cx) * inv
        if (d > 0) image[k] = Math.min(255, image[k] + Math.round(weight * d * d))
      }
    }
  }
  for (const {
    center: [x, , z],
    scale: s,
  } of data.rocks)
    disk(x, z, Math.sqrt(s[0] * s[2]) * 0.86, 246)
  for (const {
    center: [x, , z],
    width,
  } of data.plants)
    disk(x, z, width * 0.71, 126)
  return image
}
export function localOcclusion(focus: Center, p: T.Node<'vec3'>) {
  const map = new T.DataTexture(null, size, size, T.RedFormat, T.UnsignedByteType)
  map.generateMipmaps = true
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  const q = p.xz.sub(vec2(...focus)).div(span)
  const edge = smoothstep(0.37, 0.5, q.x.abs().max(q.y.abs()))
  const ao = mix(texture(map, q.add(0.5)).r, float(0), edge)
  return {
    ao,
    dispose: () => map.dispose(),
    set(data: Fields) {
      map.image.data = footprints(data, focus)
      map.needsUpdate = true
    },
  }
}
