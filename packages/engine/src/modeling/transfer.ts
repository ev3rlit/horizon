import { normalized3 } from '../direction.js'
import { attempt, type Result } from '../result.js'
import { validateSolid } from './quality.js'
import type { XYZ } from './schema.js'
import type { CornerUV, ElementKey, Solid, SolidFace } from './solid.js'
import { fail } from './source.js'
import { add, cross, dot, faceNormal, minus, times } from './topology.js'

/** Explicit correspondence, including optional high-detail samples in corner order. */
export type ProjectionFace = Readonly<{
  key: ElementKey
  mask?: readonly number[]
  normals?: readonly XYZ[]
}>
export type ModelProjection = Readonly<{
  face: ElementKey
  sources: readonly ProjectionFace[]
  distance: number
  samples: readonly CornerUV[]
  optional?: boolean
}>
export type ProjectedPoint = Readonly<{
  uv: CornerUV
  position: XYZ
  source: ElementKey
  sourceUV: CornerUV
  distance: number
  normal: XYZ
  mask?: number
}>
type Miss = { index: number; uv: CornerUV; reason: 'outside' | 'missing' | 'ambiguous' }
export type ProjectionReport = Readonly<{
  face: ElementKey
  count: number
  hits: readonly (ProjectedPoint | null)[]
  losses: readonly Miss[]
}>

const unit = (v: XYZ) => normalized3(v) ?? fail('projectionNormal', ['normals'])
const det = ([x, y]: CornerUV, [u, v]: CornerUV) => x * v - y * u
const offset = (p: CornerUV, q: CornerUV): CornerUV => [p[0] - q[0], p[1] - q[1]]
const inside = (u: number, v: number): XYZ | undefined =>
  Math.min(u, v, 1 - u - v) >= -1e-10 ? [1 - u - v, u, v] : undefined

// Follow materializeModel's fan. A consistent signed UV area preserves mirrored
// charts, while a folded fan would assign two positions to the same texel.
function chart(solid: Solid, face: SolidFace) {
  const n = faceNormal(solid, face)
  let orientation = 0
  const points = face.vertices.map((i) => solid.vertices[i])
  const triangles = points.slice(2).map((c, k) => {
    const i = k + 1,
      j = k + 2
    const a = points[0],
      e1 = minus(points[i], a),
      e2 = minus(c, a)
    const st = face.uv[0],
      p = offset(face.uv[i], st),
      q = offset(face.uv[j], st)
    const area = det(p, q)
    if (!Number.isFinite(area) || area === 0 || orientation * area < 0)
      fail('uv', ['faces', JSON.stringify(face.key), 'uv', j])
    orientation = Math.sign(area)
    const t = unit(times(minus(times(e1, q[1]), times(e2, p[1])), orientation))
    // The material convention uses decreasing V for the second tangent axis.
    const b = times(cross(n, t), -orientation)
    const total = dot(n, cross(e1, e2))
    return {
      i,
      j,
      t,
      b,
      coords(uv: CornerUV) {
        const v = offset(uv, st)
        return inside(det(v, q) / area, det(p, v) / area)
      },
      weights(pos: XYZ) {
        const d = minus(pos, a)
        return inside(dot(n, cross(d, e2)) / total, dot(n, cross(e1, d)) / total)
      },
      position: ([, u, v]: XYZ) => add(a, add(times(e1, u), times(e2, v))),
      uv: ([, u, v]: XYZ): CornerUV => [st[0] + p[0] * u + q[0] * v, st[1] + p[1] * u + q[1] * v],
    }
  })
  return { n, face, triangles, origin: points[0] }
}
type Chart = ReturnType<typeof chart>
type Triangle = Chart['triangles'][number]
type Hit = { chart: Chart; source: ProjectionFace; triangle: Triangle; weights: XYZ; offset: number }

function project(normal: XYZ, position: XYZ, candidates: { chart: Chart; source: ProjectionFace }[]) {
  const hits: Hit[] = []
  for (const { chart, source } of candidates) {
    const cosine = dot(normal, chart.n)
    if (cosine <= 0) continue
    const offset = dot(minus(chart.origin, position), chart.n) / cosine
    const point = add(position, times(normal, offset))
    for (const triangle of chart.triangles) {
      const weights = triangle.weights(point)
      if (!weights) continue
      hits.push({ chart, source, triangle, weights, offset })
      break // adjacent triangles in this face share their boundary
    }
  }
  return hits
}

function transfer(hit: Hit, uv: CornerUV, position: XYZ, target: Triangle, n: XYZ): ProjectedPoint {
  const { chart, source, triangle, weights, offset } = hit
  const corners = [0, triangle.i, triangle.j]
  const blend = (values: readonly number[]) => corners.reduce((v, k, i) => v + values[k] * weights[i], 0)
  let local = chart.n
  if (source.normals) {
    const dirs = source.normals
    const axis = (k: number) => blend(dirs.map((v) => v[k]))
    local = unit(
      add(add(times(triangle.t, axis(0)), times(triangle.b, axis(1))), times(chart.n, axis(2))),
    )
  }
  return {
    uv,
    position,
    source: chart.face.key,
    sourceUV: triangle.uv(weights),
    distance: offset,
    normal: unit([dot(local, target.t), dot(local, target.b), dot(local, n)]),
    ...(source.mask ? { mask: blend(source.mask) } : {}),
  }
}

/** Project a low-detail face's UV samples onto named high-detail faces in the same
 * part-local space. Signed distances are metres along the low normal. Required misses reject the batch. */
export function projectModelSurface(
  low: Solid,
  high: Solid,
  request: ModelProjection,
): Result<ProjectionReport> {
  return attempt(() => {
    validateSolid(low, 'surface')
    if (low !== high) validateSolid(high, 'surface')
    const { face, sources, distance, samples } = request
    if (!Number.isFinite(distance) || distance < 0) fail('distance', ['distance'])
    if (!samples.length) fail('missing', ['samples'])
    const lookup = (solid: Solid, key: ElementKey) =>
      solid.faces.find((f) => JSON.stringify(f.key) === JSON.stringify(key))
    const base = lookup(low, face) ?? fail('missing', ['face'])
    const target = chart(low, base)
    const seen = new Set<string>()
    const candidates = sources.flatMap((source, i) => {
      const name = JSON.stringify(source.key)
      if (seen.has(name)) fail('duplicateKey', ['sources', i])
      seen.add(name)
      const f = lookup(high, source.key)
      if (!f || f.material !== base.material) return []
      const count = f.vertices.length
      if (source.mask && (source.mask.length !== count || !source.mask.every(Number.isFinite)))
        fail('mask', ['sources', i, 'mask'])
      if (
        source.normals &&
        (source.normals.length !== count ||
          source.normals.some((v) => v.length !== 3 || !v.every(Number.isFinite) || !normalized3(v)))
      )
        fail('projectionNormal', ['sources', i, 'normals'])
      return [{ chart: chart(high, f), source }]
    })
    const losses: Miss[] = []
    const hits = samples.map((uv, index) => {
      if (uv.length !== 2 || !uv.every(Number.isFinite)) fail('uv', ['samples', index])
      const miss = (reason: Miss['reason']) => {
        losses.push({ index, uv, reason })
        return null
      }
      let sample: { triangle: Triangle; point: XYZ } | undefined
      for (const triangle of target.triangles) {
        const weights = triangle.coords(uv)
        if (!weights) continue
        const point = triangle.position(weights)
        if (sample) {
          if (Math.hypot(...minus(sample.point, point)) > 1e-9) return miss('ambiguous')
          continue
        }
        sample = { triangle, point }
      }
      if (!sample) return miss('outside')
      const { point, triangle } = sample
      const [hit, second] = project(target.n, point, candidates)
        .filter((h) => Math.abs(h.offset) <= distance + 1e-12)
        .sort((a, b) => b.offset - a.offset)
      if (!hit) return miss('missing')
      if (second && hit.offset - second.offset <= 1e-5) return miss('ambiguous')
      return transfer(hit, uv, point, triangle, target.n)
    })
    if (losses.length && !request.optional) {
      const first = losses[0]
      fail('projection', ['samples', first.index], {
        face: JSON.stringify(face),
        total: hits.length,
        missing: losses.length,
        uv: [...first.uv],
        reason: first.reason,
      })
    }
    return { face, count: hits.length, hits, losses }
  })
}
