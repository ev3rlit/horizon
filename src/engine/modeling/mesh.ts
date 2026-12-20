import { attempt, EngineFault, issue, type SourcePath } from '../result.js'
import type { ModelPlan } from './compile.js'
import type { Shape } from './schema.js'

/** Local, counterclockwise triangles. Indexed attributes share one vertex index. */
export type Surface = Readonly<{
  position: ArrayLike<number>
  normal: ArrayLike<number>
  uv?: ArrayLike<number>
  index?: ArrayLike<number>
}>
export type Tessellate = (shape: Readonly<Shape>) => Surface
export type MeshRange = Readonly<{ first: number; count: number; source: SourcePath }>
export type ModelMesh = Readonly<{
  position: Float32Array
  normal: Float32Array
  color: Float32Array
  uv: Float32Array
  ranges: readonly MeshRange[]
}>

function fail(code: string, path: SourcePath): never {
  throw new EngineFault(issue('model.' + code, { phase: 'compile', path }))
}
function linear(c: number) {
  const v = c / 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}
const vertexLimit = 3_000_000

/** Resolve each distinct shape once and allocate exactly one range per authored occurrence.
 * The caller owns the returned buffers. No scene, graphics device or global cache is involved. */
export function bakeModel(plan: ModelPlan, tessellate: Tessellate): ModelMesh {
  const surfaces = new Map<number, Surface>()
  let vertices = 0
  const ranges = plan.instances.map(({ shape, source }) => {
    let surface = surfaces.get(shape)
    if (!surface) {
      surface = tessellate(plan.shapes[shape])
      const n = surface.position.length
      if (
        !Number.isSafeInteger(n) ||
        n <= 0 ||
        n % 3 ||
        surface.normal.length !== n ||
        (surface.uv && surface.uv.length !== (n / 3) * 2)
      )
        fail('attributes', source)
      surfaces.set(shape, surface)
    }
    const count = surface.index?.length ?? surface.position.length / 3
    if (!Number.isSafeInteger(count) || count <= 0 || count % 3) fail('triangles', source)
    const first = vertices
    vertices += count
    if (vertices > vertexLimit) fail('vertexLimit', source)
    return { first, count, source }
  })
  const position = new Float32Array(vertices * 3),
    normal = new Float32Array(vertices * 3),
    color = new Float32Array(vertices * 3),
    uv = new Float32Array(vertices * 2)
  plan.instances.forEach(({ matrix, shape, color: tint, reversed }, row) => {
    const { source, first, count } = ranges[row]
    const surface = surfaces.get(shape)!
    const [a, b, c, d, e, f, g, h, i, tx, ty, tz] = matrix
    // Cofactor columns are proportional to inverse transpose. Restore determinant sign
    // and reverse winding together for reflections, including nested non-uniform scales.
    const ax = e * i - f * h,
      ay = f * g - d * i,
      az = d * h - e * g
    const bx = h * c - i * b,
      by = i * a - g * c,
      bz = g * b - h * a
    const cx = b * f - c * e,
      cy = c * d - a * f,
      cz = a * e - b * d
    const rgb = parseInt(tint.slice(1), 16)
    const r = linear(rgb >> 16),
      green = linear((rgb >> 8) & 255),
      blue = linear(rgb & 255)
    for (let j = 0; j < count; j++) {
      const corner = reversed && j % 3 !== 0 ? j + (j % 3 === 1 ? 1 : -1) : j
      const k = surface.index ? surface.index[corner] : corner
      if (!Number.isInteger(k) || k < 0 || k * 3 >= surface.position.length) fail('index', source)
      const p = k * 3,
        q = (first + j) * 3
      const x = surface.position[p],
        y = surface.position[p + 1],
        z = surface.position[p + 2]
      position[q] = a * x + d * y + g * z + tx
      position[q + 1] = b * x + e * y + h * z + ty
      position[q + 2] = c * x + f * y + i * z + tz
      const nx = surface.normal[p],
        ny = surface.normal[p + 1],
        nz = surface.normal[p + 2]
      const u = ax * nx + bx * ny + cx * nz,
        v = ay * nx + by * ny + cy * nz,
        w = az * nx + bz * ny + cz * nz
      const length = Math.hypot(u, v, w) * (reversed ? -1 : 1)
      if (!length || !Number.isFinite(length)) fail('normal', source)
      normal[q] = u / length
      normal[q + 1] = v / length
      normal[q + 2] = w / length
      color[q] = r
      color[q + 1] = green
      color[q + 2] = blue
      if (surface.uv) {
        uv[(first + j) * 2] = surface.uv[k * 2]
        uv[(first + j) * 2 + 1] = surface.uv[k * 2 + 1]
      }
      if (
        !Number.isFinite(
          position[q] +
            position[q + 1] +
            position[q + 2] +
            uv[(first + j) * 2] +
            uv[(first + j) * 2 + 1],
        )
      )
        fail('vertex', source)
    }
  })
  return { position, normal, color, uv, ranges }
}
export const bakeModelResult = (plan: ModelPlan, tessellate: Tessellate) =>
  attempt(() => bakeModel(plan, tessellate), 'compile', 'model.tessellate')
