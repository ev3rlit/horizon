import * as T from 'three/webgpu'
import { mix, smoothstep, texture, vec2, float, uniform, dot } from 'three/tsl'
import { windFrame, bedSize, contactSpan } from '../engine/sand'
import type { Geometry } from '../engine/compile'

const size = 1024
type Fields = Pick<Geometry, 'rocks' | 'plants'>
type Center = [number, number]

// A scalar footprint is the approximate fraction of blocked skylight.
// Accumulate in integer units with saturation for order-independent edits.
export function footprints(data: Fields, focus: Center, span = 128, heading?: number, oriented = false) {
  const wind = heading === undefined ? undefined : windFrame(heading)
  if (!Number.isFinite(span) || span <= 0) throw RangeError('접촉 영역의 폭을 확인하세요.')
  const image = new Uint8Array(size * size)
  const levels = new Map<number, Uint8Array>([[size, image]])
  function disk(x: number, z: number, radius: number, weight: number, breadth = radius, yaw?: number) {
    // Dense fields of 200 m boulders are valid world data. Sample broad
    // footprints on coarser grids, capping raster work per instance.
    // Offset the wake downwind so the upwind edge starts inside the obstacle.
    if (wind) {
      const reach = Math.min(12, 2.75 * radius)
      x += wind.x * reach
      z += wind.z * reach
      radius = reach + 0.24 * breadth
    }
    let side = size
    while (side > 16 && (radius * side) / span > (oriented ? 96 : 32)) side /= 4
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
    const across = 1 / Math.max(1.1, breadth * scale)
    const elongation = Math.max(0, across * across - inv)
    const axis = yaw === undefined ? wind : { x: Math.cos(yaw), z: -Math.sin(yaw) }
    for (let y = top; y <= bottom; y++) {
      const h = 1 - (y - cy) * (y - cy) * inv
      let k = left + y * side
      for (let i = left; i <= right; i++, k++) {
        const v = axis ? (y - cy) * axis.x - (i - cx) * axis.z : 0
        const d = h - (i - cx) * (i - cx) * inv - v * v * elongation
        if (d > 0) target[k] = Math.min(255, target[k] + Math.round(weight * d * d))
      }
    }
  }
  for (const {
    center: [x, , z],
    scale: s,
    yaw,
  } of data.rocks)
    if (oriented && !wind) {
      // Match the yaw and unequal plan dimensions of the scanned slab.
      const major = Math.max(s[0], s[2]),
        minor = Math.min(s[0], s[2])
      disk(x, z, major * 0.73, 207, minor * 0.73, s[0] >= s[2] ? yaw : yaw + Math.PI / 2)
    } else
      disk(
        x,
        z,
        Math.sqrt(s[0] * s[2]) * (wind ? 0.61 : 0.86),
        wind ? Math.min(248, Math.round(s[1] * 224)) : 246,
      )
  for (const {
    center: [x, , z],
    width,
  } of data.plants)
    disk(x, z, width * 0.71, wind ? 68 : 126)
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
// R = original skylight occlusion, G = fine sand, BA = -dHeight/dXZ.
// Zero slope is exactly 128. A single mip chain keeps the three fields
// aligned at distance. This relief is optical, not a collision surface.
export function packWakes(data: Fields, focus: Center, span: number, heading: number) {
  const ao = footprints(data, focus, span)
  const wake = footprints(data, focus, span, heading)
  const rgba = new Uint8Array(4 * ao.length)
  const scale = (0.085 * size) / (2 * span)
  const slope = (a: number, b: number) => Math.max(0, Math.min(255, 128 + Math.round((a - b) * scale)))
  for (let i = 0; i < ao.length; i++) {
    const x = i % size
    rgba[i * 4] = ao[i]
    rgba[i * 4 + 1] = wake[i]
    rgba[i * 4 + 2] = x === 0 || x === size - 1 ? 128 : slope(wake[i - 1], wake[i + 1])
    rgba[i * 4 + 3] = i < size || i >= ao.length - size ? 128 : slope(wake[i - size], wake[i + size])
  }
  return rgba
}
export function localOcclusion(
  focus: Center,
  p: T.Node<'vec3'>,
  span = contactSpan,
  heading?: number,
  bed = false,
) {
  const map = new T.DataTexture(
    null,
    size,
    size,
    heading === undefined ? T.RedFormat : T.RGBAFormat,
    T.UnsignedByteType,
  )
  map.generateMipmaps = true
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  const q = p.xz.sub(vec2(...focus)).div(span)
  const edge = smoothstep(0.37, 0.5, q.x.abs().max(q.y.abs()))
  const heights = bed
    ? new T.DataTexture(null, bedSize, bedSize, T.RGFormat, T.UnsignedByteType)
    : undefined
  const base = uniform(0),
    scale = uniform(1)
  if (heights) heights.magFilter = heights.minFilter = T.LinearFilter
  // RG stores high and low bytes. Decode only after bilinear filtering.
  const clearance = heights
    ? p.y.sub(base).sub(dot(texture(heights, q.add(0.5)).rg, vec2(256 / 257, 1 / 257)).mul(scale))
    : undefined
  const tile = texture(map, q.add(0.5))
  const ao = mix(tile.r, float(0), edge)
  const wake =
    heading === undefined
      ? undefined
      : {
          clearance,
          interior: edge.oneMinus(),
          amount: tile.g.mul(edge.oneMinus()),
          slope: tile.ba.sub(128 / 255).mul(edge.oneMinus()),
        }
  return {
    ao,
    wake,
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
        .mul(edge.oneMinus())
    },
    dispose() {
      map.dispose()
      heights?.dispose()
    },
    set(data: Geometry) {
      if (heights) {
        const bed = data.terrain.sandBed
        if (!bed) throw new Error('사암 지표의 높이 정보가 없습니다.')
        heights.image.data = bed.samples
        heights.needsUpdate = true
        base.value = bed.base
        scale.value = bed.scale
      }
      map.image.data =
        heading === undefined ? footprints(data, focus, span) : packWakes(data, focus, span, heading)
      map.needsUpdate = true
    },
  }
}

// Mountain shots can be kilometres away from the survey focus. Snap every
// level of the footprint pyramid to whole texels. A 16 m shift is exactly
// two texels even on the coarsest 16 x 16 grid. No visible receiver sees
// the tile boundary (54 m fade + 8 m drift < 64 m half extent).
export function travellingContacts(p: T.Node<'vec3'>, distance: T.Node<'float'>) {
  const center = new T.Vector2(Infinity, Infinity)
  const map = new T.DataTexture(null, size, size, T.RedFormat, T.UnsignedByteType)
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  map.generateMipmaps = true
  const q = p.xz.sub(uniform(center)).div(contactSpan).add(0.5)
  const ao = texture(map, q).r.mul(smoothstep(36, 54, distance).oneMinus())
  let lastRocks: Fields['rocks'] | undefined, lastPlants: Fields['plants'] | undefined
  return {
    center,
    map,
    ao,
    track(eye: T.Vector3, rocks?: Fields['rocks'], plants?: Fields['plants']) {
      const x = Math.round(eye.x / 16) * 16,
        z = Math.round(eye.z / 16) * 16
      if (center.x === x && center.y === z && rocks === lastRocks && plants === lastPlants) return
      center.set(x, z)
      lastRocks = rocks
      lastPlants = plants
      map.image.data = footprints(
        { rocks: rocks ?? [], plants: plants ?? [] },
        [x, z],
        contactSpan,
        undefined,
        true,
      )
      map.needsUpdate = true
    },
    dispose() {
      map.dispose()
    },
  }
}
