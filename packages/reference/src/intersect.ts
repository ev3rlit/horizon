import { add, scale, type Ray, type Vec } from './math'
import type { Triangle } from './scene'

// A textured triangle may supply a linear diffuse reflectance at the hit.
// Keep the original material ID for diagnostics and the geometric normal for transport.
export type Hit = { face: Triangle; t: number; albedo?: Vec }
export interface Intersector {
  closest(ray: Ray, tMax?: number, tMin?: number): Hit | null
  occluded(ray: Ray, tMax: number, tMin?: number): boolean
}

// Offset in the outgoing hemisphere, scaling with the magnitude of world coordinates.
export function offset(p: Vec, n: Vec) {
  const magnitude = Math.max(1, Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2]))
  return add(p, scale(n, 128 * Number.EPSILON * magnitude))
}

// Keep hot vertex reads in one numeric array while preserving stable source IDs.
export function pack(faces: readonly Triangle[]) {
  const xyz = new Float64Array(faces.length * 9)
  faces.forEach(({ a, b, c }, i) => {
    xyz.set(a, i * 9)
    xyz.set(b, i * 9 + 3)
    xyz.set(c, i * 9 + 6)
  })
  return { faces, xyz }
}

// Shear into ray space once per query. Adjacent triangles use the same projected
// endpoints in opposite order, so rounding cannot open a crack at a shared edge.
export class Query {
  private readonly x: number
  private readonly y: number
  private readonly z: number
  private readonly sx: number
  private readonly sy: number
  private readonly sz: number
  face: Triangle | null = null
  readonly inverse: Vec
  readonly origin: Vec

  constructor(
    ray: Ray,
    public limit: number,
    readonly min: number,
    readonly any: boolean,
  ) {
    const d = ray.direction
    this.inverse = [1 / d[0], 1 / d[1], 1 / d[2]]
    this.origin = [ray.origin[0], ray.origin[1], ray.origin[2]]
    let z = Math.abs(d[0]) > Math.abs(d[1]) ? 0 : 1
    if (Math.abs(d[2]) > Math.abs(d[z])) z = 2
    this.z = z
    this.x = (z + 1) % 3
    this.y = (z + 2) % 3
    this.sx = d[this.x] / d[z]
    this.sy = d[this.y] / d[z]
    this.sz = 1 / d[z]
  }

  // Both ends are open. A tie at an already accepted hit goes to the lower source ID.
  visit({ faces, xyz }: ReturnType<typeof pack>) {
    const { x, y, z, sx, sy, sz } = this
    const o = this.origin
    const ox = o[x],
      oy = o[y],
      oz = o[z]
    for (let i = 0; i < faces.length; i++) {
      const face = faces[i]
      const j = 9 * i
      const az = xyz[j + z] - oz,
        bz = xyz[j + z + 3] - oz,
        cz = xyz[j + z + 6] - oz
      const ax = xyz[j + x] - ox - sx * az,
        ay = xyz[j + y] - oy - sy * az
      const bx = xyz[j + x + 3] - ox - sx * bz,
        by = xyz[j + y + 3] - oy - sy * bz
      const cx = xyz[j + x + 6] - ox - sx * cz,
        cy = xyz[j + y + 6] - oy - sy * cz
      const u = bx * cy - by * cx,
        v = cx * ay - cy * ax,
        w = ax * by - ay * bx
      if ((u < 0 || v < 0 || w < 0) && (u > 0 || v > 0 || w > 0)) continue
      const det = u + v + w
      if (det === 0) continue
      const t = ((u * az + v * bz + w * cz) * sz) / det
      if (!(
        t > this.min &&
        (t < this.limit || (t === this.limit && this.face && face.id < this.face.id))
      ))
        continue
      this.face = face
      this.limit = t
      if (this.any) return true
    }
    return false
  }

  result(): Hit | null {
    return this.face ? { face: this.face, t: this.limit } : null
  }
}

export function bruteForce(faces: readonly Triangle[]): Intersector {
  const packed = pack(faces)
  return {
    closest(ray, tMax = Infinity, tMin = 0) {
      const q = new Query(ray, tMax, tMin, false)
      q.visit(packed)
      return q.result()
    },
    occluded(ray, tMax, tMin = 0) {
      return new Query(ray, tMax, tMin, true).visit(packed)
    },
  }
}
