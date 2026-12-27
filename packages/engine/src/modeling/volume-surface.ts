import { freeze } from '../declarations.js'
import { EngineFault, issue } from '../result.js'
import { placed } from './compile.js'
import { validateSolid } from './quality.js'
import type { XYZ } from './schema.js'
import type { CornerUV, ElementKey, Solid, SolidFace, SolidPart } from './solid.js'
import { cross, dot, invalidShape, minus } from './topology.js'
import type { SampledVolume, VolumeLimits, VolumeSurfaceOptions } from './volume.js'

export type VolumeReport = Readonly<{
  call: string
  method: 'tetra6'
  grid: ElementKey
  samples: number
  sampleBytes: number
  inputGuarantee: SampledVolume['guarantee']
  scalarErrorBound: { value: number; unit: 'm' }
  uv: 'dominantAxis'
  contacts: { points: number; lines: number }
  mapping: {
    kind: 'created'
    parents: readonly []
    children: readonly ElementKey[]
    cause: readonly string[]
  }
  losses: readonly { item: string; reason: string }[]
}>

type Cut = { position: XYZ; key: ElementKey; token: string; index?: number }

const permutations = [
  ['XYZ', 0, 1],
  ['XZY', 0, 2],
  ['YXZ', 1, 0],
  ['YZX', 1, 2],
  ['ZXY', 2, 0],
  ['ZYX', 2, 1],
] as const

function diagonal(a: Cut, b: Cut) {
  return a.token < b.token ? a.token + b.token : b.token + a.token
}

function cornerUV(normal: XYZ, vertices: XYZ[]): CornerUV[] {
  let k = 0
  if (Math.abs(normal[1]) > Math.abs(normal[k])) k = 1
  if (Math.abs(normal[2]) > Math.abs(normal[k])) k = 2
  const u = (k + 1) % 3,
    v = (k + 2) % 3
  return vertices.map((p) => [normal[k] < 0 ? -p[u] : p[u], p[v]])
}

function narrowed(p: XYZ): XYZ {
  return [Math.fround(p[0]), Math.fround(p[1]), Math.fround(p[2])]
}

function normal(a: XYZ, b: XYZ, c: XYZ) {
  return cross(minus(b, a), minus(c, a))
}

/** Extract the zero set of a sampled field. Exact lattice corners are shared across tetrahedra.
 * Only a closed, oriented solid that survives display precision is returned. */
export function extractVolumeSurface(
  options: VolumeSurfaceOptions,
  grid: SampledVolume,
  limits: VolumeLimits = {},
): Readonly<{ part: SolidPart; report: VolumeReport }> {
  const { id, input, method, iso } = options
  if (!id) invalidShape('id', ['id'])
  if (!grid || grid.id !== input) invalidShape('missing', ['input'])
  if (method !== 'tetra6' || grid.interpolation !== method) invalidShape('method', ['method'])
  if (iso !== 0) invalidShape('iso', ['iso'])
  const maxFaces = limits.maxFaces ?? 131072
  const maxVertices = limits.maxVertices ?? 131072
  if (
    !Number.isSafeInteger(maxFaces) ||
    !Number.isSafeInteger(maxVertices) ||
    maxFaces < 0 ||
    maxVertices < 0
  )
    invalidShape('limit', [id])
  const {
    origin,
    spacing: h,
    count: [nx, ny, nz],
    at,
  } = grid
  const strides = [1, nx, nx * ny]
  const end = 1 + nx + nx * ny
  const cells = [0, 1, nx, nx + 1, nx * ny, nx * ny + 1, end - 1, end]
  const definition: ElementKey = [
    'volume.sample@1',
    grid.id,
    grid.input,
    origin.map(String),
    String(h),
    grid.count.map(String),
    grid.edge,
    'volume.surface@1',
    method,
    String(iso),
  ]
  const vertices: XYZ[] = [],
    vertexKeys: ElementKey[] = [],
    faces: SolidFace[] = []
  const contacts = { points: 0, lines: 0 }
  const cuts = new Map<string, Cut>()
  function point(i: number): XYZ {
    return [
      origin[0] + h * (i % nx),
      origin[1] + h * (Math.floor(i / nx) % ny),
      origin[2] + h * Math.floor(i / (nx * ny)),
    ]
  }

  // A sign change ending precisely on the isosurface contributes a point key, never an edge seam.
  function cut(inside: number, outside: number) {
    const zero = at(outside) === 0
    const lo = Math.min(inside, outside),
      hi = Math.max(inside, outside)
    const token = zero ? String(outside) : lo + '/' + hi
    const existing = cuts.get(token)
    if (existing) return existing
    const key: ElementKey = zero ? ['point', String(outside)] : ['edge', String(lo), String(hi)]
    let position: XYZ
    if (zero) position = point(outside)
    else {
      const t = at(lo) / (at(lo) - at(hi))
      if (!(t > 0 && t < 1)) invalidShape('precision', [id, 'edge', lo, hi])
      const p = point(lo),
        q = point(hi)
      position = [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]), p[2] + t * (q[2] - p[2])]
    }
    const result: Cut = { position, key, token: JSON.stringify(key) }
    cuts.set(token, result)
    return result
  }

  function triangle(cell: number, perm: string, outward: XYZ, a: Cut, b: Cut, c: Cut) {
    if (faces.length >= maxFaces) invalidShape('limit', [id, 'cell', cell, perm, 'faces'])
    const winding = dot(normal(a.position, b.position, c.position), outward)
    if (!winding || !Number.isFinite(winding)) invalidShape('degenerateFace', [id, 'cell', cell, perm])
    const loop = winding > 0 ? [a, b, c] : [a, c, b]
    const [p, q, r] = loop.map((vertex) => vertex.position)
    const n = normal(p, q, r)
    const facing = dot(n, normal(narrowed(p), narrowed(q), narrowed(r)))
    if (!(facing > 0 && Number.isFinite(facing))) invalidShape('precision', [id, 'cell', cell, perm])
    const indices = loop.map((vertex) => {
      if (vertex.index === undefined) {
        if (vertices.length >= maxVertices) invalidShape('limit', [id, 'cell', cell, perm, 'vertices'])
        vertex.index = vertices.push(vertex.position) - 1
        vertexKeys.push([id, 'vertex', definition, vertex.key])
      }
      return vertex.index
    })
    faces.push({
      key: [id, 'face', definition, String(cell), perm, ...loop.map((v) => v.key)],
      vertices: indices,
      uv: cornerUV(n, [p, q, r]),
    })
  }

  let inside = false
  for (let k = 0, index = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++, index++) {
        const sample = at(index)
        if (!Number.isFinite(sample)) invalidShape('sample', [id, 'point', i, j, k])
        if (sample <= 0 && (!i || !j || !k || i === nx - 1 || j === ny - 1 || k === nz - 1))
          invalidShape('volumeBoundary', [id, 'point', i, j, k])
        if (sample < 0) inside = true
      }
  if (!inside) invalidShape('emptyShape', [id, 'input'])
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        const cell = i + nx * (j + ny * k)
        const sign = at(cell) < 0
        if (cells.every((offset) => at(cell + offset) < 0 === sign)) continue
        for (const [perm, x, y] of permutations) {
          const first = cell + strides[x]
          const negative: number[] = [],
            positive: number[] = []
          for (const v of [cell, first, first + strides[y], cell + end])
            (at(v) < 0 ? negative : positive).push(v)
          if (!negative.length || !positive.length) continue
          // Tetrahedron indices increase along each chain, so each subset is already address-sorted.
          const [a, b] = negative,
            [c, d] = positive
          const polygon =
            negative.length === 1
              ? positive.map((v) => cut(a, v))
              : positive.length === 1
                ? negative.map((v) => cut(v, c))
                : [cut(a, c), cut(a, d), cut(b, d), cut(b, c)]
          const loop = [...new Set(polygon)]
          if (loop.length < 3) {
            if (loop.length === 1) contacts.points++
            else contacts.lines++
            continue
          }
          const outward = minus(point(c), point(a))
          if (loop.length === 4 && diagonal(loop[1], loop[3]) < diagonal(loop[0], loop[2]))
            loop.push(loop.shift()!)
          triangle(cell, perm, outward, loop[0], loop[1], loop[2])
          if (loop.length === 4) triangle(cell, perm, outward, loop[0], loop[2], loop[3])
        }
      }
  const solid: Solid = { vertices, vertexKeys, faces }
  try {
    validateSolid(solid)
  } catch (error) {
    if (!(error instanceof EngineFault)) throw error
    const { code, path } = error.data
    const key = path[0] === 'faces' && typeof path[1] === 'number' ? faces[path[1]]?.key : undefined
    const cell = key ? ['cell', String(key[3]), String(key[4])] : []
    throw new EngineFault(issue(code, { ...error.data, path: [id, ...cell, ...path] }))
  }
  const losses = [{ item: 'field', reason: 'Only the piecewise linear zero surface is materialized.' }]
  if (grid.guarantee === 'signOnly')
    losses.push({
      item: 'exactDistance',
      reason: 'Combined fields preserve membership, not distance magnitude.',
    })
  return freeze({
    part: { id, solid, matrix: placed({}), color: '#ffffff' },
    report: {
      call: id,
      method,
      grid: definition,
      inputGuarantee: grid.guarantee,
      samples: nx * ny * nz,
      sampleBytes: grid.byteLength,
      contacts,
      uv: 'dominantAxis',
      // Spheres and min/max are 1-Lipschitz. Any tetrahedral interpolation is a
      // convex combination of samples at most one cell diagonal from the query.
      scalarErrorBound: { value: Math.sqrt(3) * h, unit: 'm' },
      mapping: {
        kind: 'created',
        parents: [],
        children: faces.map((face) => face.key),
        cause: [...grid.calls, grid.id, id],
      },
      losses,
    },
  } as const)
}
