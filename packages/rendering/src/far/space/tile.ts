import type { Vec3 } from '../../scene/types'
import { add, cross, dot, normalize, scaleVector, subtract } from '../../scene/math'
import { fail } from '../../ir/fault'
import { intersectBrick, type Brick, type Ray, type SpaceHit } from './brick'

/** Matches the three triangle weights used by the existing geometry impostor path. */
export function directionTiles(view: Vec3, side: 4 | 8 = 8) {
  const k = Math.abs(view[0]) + Math.abs(view[1]) + Math.abs(view[2])
  if (!Number.isFinite(k) || !k) fail('farTile', [], 'Missing view direction.')
  let x = view[0] / k,
    y = view[1] / k
  if (view[2] < 0)
    [x, y] = [(1 - Math.abs(y)) * (x >= 0 ? 1 : -1), (1 - Math.abs(x)) * (y >= 0 ? 1 : -1)]
  x = ((x + 1) * (side - 1)) / 2
  y = ((y + 1) * (side - 1)) / 2
  const i = Math.min(side - 2, Math.floor(x)),
    j = Math.min(side - 2, Math.floor(y))
  const a = x - i,
    b = y - j,
    far = a + b > 1,
    id = i + j * side
  return [
    { tile: id + (far ? side + 1 : 0), weight: Math.abs(1 - a - b) },
    { tile: id + 1, weight: far ? 1 - b : a },
    { tile: id + side, weight: far ? 1 - a : b },
  ].filter((t) => t.weight > 1e-15)
}

export function tileBasis(tile: number, side: 4 | 8 = 8) {
  if (!Number.isInteger(tile) || tile < 0 || tile >= side ** 2)
    fail('farTile', [], 'Direction outside the atlas.')
  let x = (2 * (tile % side)) / (side - 1) - 1,
    y = (2 * Math.floor(tile / side)) / (side - 1) - 1
  const z = 1 - Math.abs(x) - Math.abs(y)
  if (z < 0) [x, y] = [(1 - Math.abs(y)) * (x >= 0 ? 1 : -1), (1 - Math.abs(x)) * (y >= 0 ? 1 : -1)]
  const toward = normalize([x, y, z])
  const right = normalize(cross(Math.abs(toward[1]) > 0.99 ? [1, 0, 0] : [0, 1, 0], toward))
  const up = cross(toward, right)
  return { toward, right, up }
}

export type TileMaterial = (hit: SpaceHit) => readonly [number, number, number, number]
function vertexColor(b: Brick, hit: SpaceHit): ReturnType<TileMaterial> {
  const { colors, indices, positions } = b.mesh
  if (!colors) return [1, 1, 1, 1]
  const [a, c, d] = indices.subarray(3 * hit.face, 3 * hit.face + 3)
  const p = (i: number): Vec3 => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]]
  const e = subtract(p(c), p(a)),
    f = subtract(p(d), p(a)),
    q = subtract(hit.point, p(a))
  const n = cross(e, f),
    len = dot(n, n)
  const u = dot(n, cross(q, f)) / len,
    v = dot(n, cross(e, q)) / len
  return [0, 1, 2, 3].map(
    (k) => colors[4 * a + k] * (1 - u - v) + colors[4 * c + k] * u + colors[4 * d + k] * v,
  ) as [number, number, number, number]
}
/** One independently pageable direction. Y increases along up. Depth is signed
 * toward the eye relative to the local centre, independent of any world light. */
export function bakeTile(
  b: Brick,
  tile: number,
  texels = 64,
  layers: 1 | 2 = 1,
  shade?: TileMaterial,
  side: 4 | 8 = 8,
) {
  if (!Number.isInteger(texels) || texels < 1 || texels > 256 || ![1, 2].includes(layers))
    fail('farTile', [], 'Invalid tile size or depth count.')
  const { toward, right, up } = tileBasis(tile, side)
  // The padded brick cube can put its centre outside a slender asset.
  const hi = [...b.min]
  const { positions } = b.mesh
  for (let i = 0; i < positions.length; i++) hi[i % 3] = Math.max(hi[i % 3], positions[i])
  const center: Vec3 = b.min.map((v, k) => (v + hi[k]) / 2) as [number, number, number]
  const radius = Math.hypot(...subtract(center, b.min))
  const count = texels ** 2 * layers
  const normal = new Float32Array(3 * count),
    color = new Float32Array(4 * count)
  const depth = new Float32Array(count).fill(-Infinity),
    face = new Uint32Array(count).fill(0xffffffff)
  const direction = scaleVector(toward, -1)
  const front = add(center, scaleVector(toward, radius))
  const offset = (k: number) => radius * (((k + 0.5) * 2) / texels - 1)
  for (let y = 0; y < texels; y++)
    for (let x = 0; x < texels; x++) {
      const origin = add(front, add(scaleVector(right, offset(x)), scaleVector(up, offset(y))))
      let after = -Infinity
      for (let l = 0; l < layers; l++) {
        const hit = intersectBrick(b, { origin, direction }, after)
        if (!hit) break
        const i = l * texels ** 2 + y * texels + x
        depth[i] = radius - hit.distance
        face[i] = hit.face
        normal.set(hit.normal, i * 3)
        color.set(shade ? shade(hit) : vertexColor(b, hit), i * 4)
        after = hit.distance + 1e-7 * b.step
      }
    }
  return { toward, right, up, center, radius, texels, layers, tile, depth, face, normal, color }
}

export type DepthTile = ReturnType<typeof bakeTile>
export type TileHit = SpaceHit & { layer: number; texel: number }
/** Traverse the projected ray in texel order. Only accept a depth if the hit
 * reprojects into its own texel. No interpolation across unrelated sheets. */
export function intersectTile(
  tile: DepthTile,
  ray: Ray,
  accept: (index: number) => boolean = () => true,
): TileHit | null {
  const { texels: n, toward, right, up, center, radius, layers, depth, normal, face } = tile
  const from = subtract(ray.origin, center),
    dir = normalize(ray.direction, [0, 0, 0])
  const vz = dot(toward, dir),
    z = dot(toward, from)
  if (vz >= 0) return null
  const a = [right, up].map((axis) => ((dot(axis, from) / radius + 1) * n) / 2)
  const d = [right, up].map((axis) => ((dot(axis, dir) / radius) * n) / 2)
  let start = Math.max(0, (radius - z) / vz),
    stop = (-radius - z) / vz
  for (let k = 0; k < 2; k++) {
    if (!d[k]) {
      if (a[k] < 0 || a[k] >= n) return null
      continue
    }
    const f = -a[k] / d[k],
      b = (n - a[k]) / d[k]
    start = Math.max(start, Math.min(f, b))
    stop = Math.min(stop, Math.max(f, b))
  }
  const cell = a.map((v, k) => Math.min(n - 1, Math.max(0, Math.floor(v + start * d[k]))))
  const exits = d.map((v, k) => (v ? (cell[k] + Number(v > 0) - a[k]) / v : Infinity))
  while (start <= stop) {
    const axis = exits[1] < exits[0] ? 1 : 0
    const end = Math.min(exits[axis], stop)
    for (let layer = 0; layer < layers; layer++) {
      const index = layer * n * n + cell[1] * n + cell[0]
      if (face[index] === 0xffffffff || !accept(index)) continue
      const distance = (depth[index] - z) / vz
      if (distance < start || distance > end) continue
      const hit: TileHit = {
        point: add(ray.origin, scaleVector(dir, distance)),
        distance,
        layer,
        face: face[index],
        texel: index,
        normal: [normal[index * 3], normal[index * 3 + 1], normal[index * 3 + 2]],
      }
      return hit
    }
    if (end >= stop) return null
    start = end
    cell[axis] += Math.sign(d[axis])
    if (cell[axis] < 0 || cell[axis] >= n) return null
    exits[axis] += 1 / Math.abs(d[axis])
  }
  return null
}

/** Explicit bake dependencies. A light change never changes any of these revisions. */
export function tileCache() {
  const cache = new Map<string, DepthTile>()
  return {
    get(
      brick: Brick,
      sourceRevision: number,
      material: string,
      materialRevision: number,
      tile: number,
      texels: number,
      layers: 1 | 2,
      shade?: TileMaterial,
    ) {
      const key = JSON.stringify([
        brick.mesh.id,
        brick.size,
        sourceRevision,
        material,
        materialRevision,
        tile,
        texels,
        layers,
      ])
      let value = cache.get(key)
      if (!value) cache.set(key, (value = bakeTile(brick, tile, texels, layers, shade)))
      return value
    },
    clear: () => cache.clear(),
  }
}
