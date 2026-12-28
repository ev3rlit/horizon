import { add, cross, dot, normalize, scaleVector, subtract } from '../../scene/math'
import type { Mesh, Vec3 } from '../../scene/types'
import { fail } from '../../ir/fault'
import { checkGeometryMesh } from '../../virtual/codec'

export type Ray = Readonly<{ origin: Vec3; direction: Vec3 }>
export type SpaceHit = Readonly<{ point: Vec3; normal: Vec3; distance: number; face: number }>
export type Brick = Readonly<{
  size: 8 | 16
  min: Vec3
  step: number
  mask: Uint32Array
  prefix: Uint32Array
  offsets: Uint32Array
  faces: Uint32Array
  mesh: Mesh
}>
const point = (positions: Float32Array, i: number): Vec3 => [
  positions[i * 3],
  positions[i * 3 + 1],
  positions[i * 3 + 2],
]
function bits(n: number) {
  n = n - ((n >>> 1) & 0x55555555)
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333)
  return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24
}
const spread = (n: number) => (n & 1) | ((n & 2) << 2) | ((n & 4) << 4) | ((n & 8) << 6)
export const morton = (x: number, y: number, z: number) =>
  spread(x) | (spread(y) << 1) | (spread(z) << 2)
function rank(b: Brick, key: number) {
  const i = key >>> 5,
    bit = 1 << (key & 31)
  return b.mask[i] & bit ? b.prefix[i] + bits(b.mask[i] & (bit - 1)) : -1
}

/** Bake a conservative surface directory. Each occupied cell stores only overlapping
 * triangle references; the source payload can be replaced by sampled directional hits. */
export function bakeBrick(mesh: Mesh, size: 8 | 16 = 8): Brick {
  if (size !== 8 && size !== 16) fail('farBrick', [mesh.id], 'Expected an 8 or 16 cell brick.')
  checkGeometryMesh(mesh)
  const min: [number, number, number] = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < mesh.positions.length; i++) {
    const v = mesh.positions[i],
      k = i % 3
    min[k] = Math.min(min[k], v)
    max[k] = Math.max(max[k], v)
  }
  const step = Math.max(...max.map((x, i) => x - min[i])) / size
  if (!(step > 0 && Number.isFinite(step))) fail('farBrick', [mesh.id], 'A brick needs finite extent.')
  const mask = new Uint32Array(size ** 3 / 32),
    prefix = new Uint32Array(mask.length)
  const lists = new Map<number, number[]>()
  const clamp = (x: number) => Math.max(0, Math.min(size - 1, Math.floor(x)))
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const vs = [0, 1, 2].map((k) =>
      scaleVector(subtract(point(mesh.positions, mesh.indices[i + k]), min), 1 / step),
    )
    const lo = [0, 1, 2].map((k) => clamp(Math.min(...vs.map((v) => v[k])) - 1e-8))
    const hi = [0, 1, 2].map((k) => clamp(Math.max(...vs.map((v) => v[k])) + 1e-8))
    const [a, b, c] = vs
    const edges = [subtract(b, a), subtract(c, b), subtract(a, c)]
    const axes: Vec3[] = [cross(edges[0], edges[1])]
    for (const e of edges) axes.push(cross(e, [1, 0, 0]), cross(e, [0, 1, 0]), cross(e, [0, 0, 1]))
    const intervals = axes.map((n) => {
      const d = vs.map((v) => dot(n, v)),
        half = 0.50000001 * (Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2]))
      return { n, lower: Math.min(...d) - half, upper: Math.max(...d) + half }
    })
    for (let z = lo[2]; z <= hi[2]; z++)
      for (let y = lo[1]; y <= hi[1]; y++)
        for (let x = lo[0]; x <= hi[0]; x++) {
          if (
            intervals.some(({ n, lower, upper }) => {
              const d = n[0] * (x + 0.5) + n[1] * (y + 0.5) + n[2] * (z + 0.5)
              return d < lower || d > upper
            })
          )
            continue
          const key = morton(x, y, z)
          mask[key >>> 5] |= 1 << (key & 31)
          let list = lists.get(key)
          if (!list) lists.set(key, (list = []))
          list.push(i / 3)
        }
  }
  for (let i = 1; i < mask.length; i++) prefix[i] = prefix[i - 1] + bits(mask[i - 1])
  const keys = [...lists.keys()].sort((a, b) => a - b)
  const offsets = new Uint32Array(keys.length + 1)
  keys.forEach((key, i) => (offsets[i + 1] = offsets[i] + lists.get(key)!.length))
  const faces = new Uint32Array(offsets[keys.length])
  keys.forEach((key, i) => faces.set(lists.get(key)!, offsets[i]))
  return { mesh, size, min, step, mask, prefix, offsets, faces }
}

function boxSpan(ray: Ray, min: Vec3, width: number) {
  let start = 0,
    end = Infinity
  for (let k = 0; k < 3; k++) {
    const a = min[k] - ray.origin[k],
      d = ray.direction[k]
    if (d === 0) {
      if (a > 0 || a + width < 0) return null
      continue
    }
    start = Math.max(start, (d > 0 ? a : a + width) / d)
    end = Math.min(end, (d > 0 ? a + width : a) / d)
  }
  return end >= start ? ([start, end] as const) : null
}

function faceHit(mesh: Mesh, face: number, ray: Ray): SpaceHit | null {
  const { positions, indices, normals } = mesh
  const i = indices[3 * face],
    j = indices[3 * face + 1],
    k = indices[3 * face + 2]
  const p = point(positions, i)
  const ab = subtract(point(positions, j), p),
    ac = subtract(point(positions, k), p)
  const n = cross(ray.direction, ac),
    det = dot(n, ab)
  if (det === 0) return null
  const t = subtract(ray.origin, p),
    u = dot(n, t) / det
  if (u < 0 || u > 1) return null
  const q = cross(t, ab),
    v = dot(ray.direction, q) / det
  if (v < 0 || u + v > 1) return null
  const distance = dot(ac, q) / det
  if (distance < 0) return null
  const normal = normalize(
    add(
      scaleVector(point(normals, i), 1 - u - v),
      add(scaleVector(point(normals, j), u), scaleVector(point(normals, k), v)),
    ),
  )
  return { point: add(ray.origin, scaleVector(ray.direction, distance)), distance, normal, face }
}
function cellHit(
  b: Brick,
  key: number,
  ray: Ray,
  start: number,
  end: number,
  after: number,
  accept: (hit: SpaceHit) => boolean,
) {
  const index = rank(b, key)
  if (index < 0) return null
  let first: SpaceHit | null = null
  for (let j = b.offsets[index]; j < b.offsets[index + 1]; j++) {
    const hit = faceHit(b.mesh, b.faces[j], ray)
    if (
      !hit ||
      hit.distance <= after ||
      hit.distance < start - b.step * 1e-7 ||
      hit.distance > end + b.step * 1e-7
    )
      continue
    if ((!first || first.distance > hit.distance) && accept(hit)) first = hit
  }
  return first
}
const unit = (ray: Ray) => {
  if (
    !ray.origin.every(Number.isFinite) ||
    !ray.direction.every(Number.isFinite) ||
    !Math.hypot(...ray.direction)
  )
    fail('farRay', [], 'Invalid ray.')
  return { ...ray, direction: normalize(ray.direction) }
}
/** Monotone DDA. There is no artificial iteration limit that turns a long ray into a miss. */
export function intersectBrick(
  b: Brick,
  input: Ray,
  after = -Infinity,
  accept: (hit: SpaceHit) => boolean = () => true,
): SpaceHit | null {
  const ray = unit(input)
  const span = boxSpan(ray, b.min, b.size * b.step)
  if (!span) return null
  let [start] = span
  const d = ray.direction
  const at = ray.origin.map((o, k) =>
    Math.min(b.size - 1, Math.max(0, Math.floor((o + d[k] * start - b.min[k]) / b.step))),
  )
  const t = d.map((v, k) =>
    v === 0 ? Infinity : (b.min[k] + (at[k] + Number(v > 0)) * b.step - ray.origin[k]) / v,
  )
  while (start <= span[1]) {
    let k = t[1] < t[0] ? 1 : 0
    if (t[2] < t[k]) k = 2
    const hit = cellHit(
      b,
      morton(at[0], at[1], at[2]),
      ray,
      start,
      Math.min(span[1], t[k]),
      after,
      accept,
    )
    if (hit) return hit
    at[k] += Math.sign(d[k])
    if (at[k] < 0 || at[k] >= b.size) return null
    start = t[k]
    t[k] += b.step / Math.abs(d[k])
  }
  return null
}

/** Alternative acceleration structure built from the identical coverage bits. */
export function octree(b: Brick) {
  const masks: number[] = [0],
    offsets: number[] = [0]
  function fill(i: number, level: number, key: number) {
    const children: number[] = []
    for (let c = 0; c < 8; c++) {
      const first = (key * 8 + c) * 8 ** (level - 1)
      for (let j = first; j < first + 8 ** (level - 1); j++)
        if (rank(b, j) >= 0) {
          masks[i] |= 1 << c
          children.push(c)
          break
        }
    }
    offsets[i] = masks.length
    if (level > 1) {
      for (const _ of children) {
        masks.push(0)
        offsets.push(0)
      }
      children.forEach((c, k) => fill(offsets[i] + k, level - 1, key * 8 + c))
    }
  }
  fill(0, Math.log2(b.size), 0)
  const mask = Uint8Array.from(masks),
    offset = Uint32Array.from(offsets)
  return {
    mask,
    offset,
    intersect(input: Ray): SpaceHit | null {
      const ray = unit(input)
      let best: SpaceHit | null = null
      function visit(i: number, key: number, min: Vec3, side: number) {
        let j = offset[i]
        for (let c = 0; c < 8; c++)
          if (mask[i] & (1 << c)) {
            const w = (side * b.step) / 2
            const corner = add(min, [(c & 1) * w, ((c >> 1) & 1) * w, ((c >> 2) & 1) * w])
            const span = boxSpan(ray, corner, w)
            if (span && (!best || span[0] <= best.distance)) {
              if (side === 2) {
                const hit = cellHit(b, key * 8 + c, ray, span[0], span[1], -Infinity, () => true)
                if (hit && (!best || hit.distance < best.distance)) best = hit
              } else visit(j, key * 8 + c, corner, side / 2)
            }
            j++
          }
      }
      visit(0, 0, b.min, b.size)
      return best
    },
  }
}

/** Inputs share the same ray indices. Never multiply marginal coverage. */
export function jointCoverage(layers: readonly number[], samples: number) {
  if (!Number.isInteger(samples) || samples < 1 || samples > 32)
    fail('farCoverage', [], 'Expected 1–32 corresponding rays.')
  const valid = 0xffffffff >>> (32 - samples)
  let mask = 0
  const first = layers.map((layer) => {
    if (!Number.isInteger(layer) || layer < 0 || layer > valid)
      fail('farCoverage', [], 'Mask exceeds the shared ray count.')
    const front = (~mask & layer) >>> 0
    mask |= layer
    return front
  })
  const through = samples - bits(mask)
  return { first, mask: mask >>> 0, through, transmission: through / samples, occluder: through === 0 }
}
