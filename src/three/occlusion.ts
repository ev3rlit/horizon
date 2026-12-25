import * as T from 'three/webgpu'
import { mix, smoothstep, texture, vec2, float } from 'three/tsl'
import type { Geometry } from '../../packages/engine/src/compile'

const size = 1024
type Fields = Pick<Geometry, 'rocks' | 'plants'>
type Center = [number, number]

// A scalar footprint is the approximate fraction of blocked skylight.
// Accumulate in integer units with saturation for order-independent edits.
export function footprints(data: Fields, focus: Center, span = 128) {
  if (!Number.isFinite(span) || span <= 0) throw RangeError('접촉 영역의 폭을 확인하세요.')
  const image = new Uint8Array(size * size)
  const levels = new Map<number, Uint8Array>([[size, image]])
  function disk(x: number, z: number, radius: number, weight: number) {
    // Dense fields of 200 m boulders are valid world data. Sample broad
    // footprints on coarser grids, capping raster work per instance.
    let side = size
    while (side > 16 && (radius * side) / span > 32) side /= 4
    const scale = side / span
    const cx = (x - focus[0]) * scale + (side - 1) / 2
    const cy = (z - focus[1]) * scale + (side - 1) / 2
    const r = Math.max(1.1, radius * scale)
    const left = Math.max(0, Math.ceil(cx - r)),
      right = Math.min(side - 1, Math.floor(cx + r))
    const top = Math.max(0, Math.ceil(cy - r)),
      bottom = Math.min(side - 1, Math.floor(cy + r))
    if (right < left || bottom < top) return
    let target = levels.get(side)
    if (!target) {
      target = new Uint8Array(side * side)
      levels.set(side, target)
    }
    const inv = 1 / (r * r)
    for (let y = top; y <= bottom; y++) {
      const h = 1 - (y - cy) * (y - cy) * inv
      let k = left + y * side
      for (let i = left; i <= right; i++, k++) {
        const d = h - (i - cx) * (i - cx) * inv
        if (d > 0) target[k] = Math.min(255, target[k] + Math.round(weight * d * d))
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
  for (const [side, mask] of levels) {
    if (side === size) continue
    const cells = Array.from({ length: size }, (_, i) => {
      const t = Math.max(0, ((i + 0.5) * side) / size - 0.5)
      const a = Math.floor(t)
      return { a, b: Math.min(a + 1, side - 1), f: t - a }
    })
    let k = 0
    for (const { a, b, f } of cells) {
      const top = a * side,
        bottom = b * side
      for (let i = 0; i < size; i++, k++) {
        const x = cells[i]
        const u = mask[top + x.a] * (1 - x.f) + mask[top + x.b] * x.f
        const v = mask[bottom + x.a] * (1 - x.f) + mask[bottom + x.b] * x.f
        image[k] = Math.min(255, image[k] + Math.round(u * (1 - f) + v * f))
      }
    }
  }
  return image
}
export function localOcclusion(
  focus: Center,
  p: T.Node<'vec3'>,
  span = 128,
  detail?: { focus: Center; span: number },
) {
  const map = new T.DataTexture(null, size, size, detail ? T.RGFormat : T.RedFormat, T.UnsignedByteType)
  map.generateMipmaps = true
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  // Different spatial scales, one binding. The two linear occlusion fields
  // use the same sampler and mip policy and are uploaded together.
  const projection = (center: Center, range: number, channel: 'r' | 'g') => {
    const q = p.xz.sub(vec2(...center)).div(range)
    const edge = (at: T.Node<'vec2'>) => smoothstep(0.37, 0.5, at.x.abs().max(at.y.abs()))
    const sample = (at: T.Node<'vec2'>) => mix(texture(map, at.add(0.5))[channel], float(0), edge(at))
    return {
      q,
      edge,
      ao: sample(q),
      offset: (meters: T.Node<'vec2'>) => sample(q.add(meters.div(range))),
    }
  }
  const { q, edge, ao, offset } = projection(focus, span, 'r')
  return {
    ao,
    offset,
    detail: detail ? projection(detail.focus, detail.span, 'g') : undefined,
    // On flat pans a short trail opposite the sun anchors the sparse tufts.
    // Only evaluate this approximation where the local footprint map exists.
    trail(sun: T.Node<'vec3'>) {
      // At the receiver, look *toward* the sun for a possible blocker.
      const offset = sun.xz.div(sun.y.max(0.16)).div(span)
      const sample = (h: number) => texture(map, q.add(0.5).add(offset.mul(h))).r
      return sample(0.07)
        .mul(0.52)
        .add(sample(0.15).mul(0.31))
        .add(sample(0.22).mul(0.17))
        .mul(edge(q).oneMinus())
    },
    dispose: () => map.dispose(),
    set(data: Fields) {
      const wide = footprints(data, focus, span)
      if (detail) {
        const fine = footprints(data, detail.focus, detail.span)
        const pixels = new Uint8Array(wide.length * 2)
        for (let i = 0; i < wide.length; i++) {
          pixels[2 * i] = wide[i]
          pixels[2 * i + 1] = fine[i]
        }
        map.image.data = pixels
      } else map.image.data = wide
      map.needsUpdate = true
    },
  }
}
