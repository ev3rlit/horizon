import { freeze } from '../declarations.js'
import { normalized3 } from '../direction.js'
import { EngineFault, issue, type SourcePath } from '../result.js'
import type { XYZ } from './schema.js'
import type { CornerUV, ElementKey, Solid, SolidFace } from './solid.js'

export function invalidShape(code: string, path: SourcePath = []): never {
  throw new EngineFault(issue('model.' + code, { phase: 'validation', path }))
}

export const minus = (a: XYZ, b: XYZ): XYZ => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const add = (a: XYZ, b: XYZ): XYZ => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const times = (a: XYZ, n: number): XYZ => [a[0] * n, a[1] * n, a[2] * n]
export const dot = (a: XYZ, b: XYZ) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: XYZ, b: XYZ): XYZ => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]

/** Build six oriented faces. Coordinate signs identify vertices independently of dimensions. */
export function boxSolid(id: string, size: XYZ): Solid {
  size.forEach((value, i) => {
    if (!(value > 0 && Number.isFinite(value))) invalidShape('size', ['size', i])
  })
  const vertices = Array.from({ length: 8 }, (_, i): XYZ => [
    ((i & 1 ? 1 : -1) * size[0]) / 2,
    ((i & 2 ? 1 : -1) * size[1]) / 2,
    ((i & 4 ? 1 : -1) * size[2]) / 2,
  ])
  const vertexKeys = vertices.map((p) => [
    id,
    'vertex',
    ...p.map((v, i) => (v > 0 ? '+' : '-') + 'XYZ'[i]),
  ])
  const face = (name: string, ...indices: number[]): SolidFace => ({
    key: [id, 'face', name],
    vertices: indices,
    uv: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
  })
  return freeze({
    vertices,
    vertexKeys,
    faces: [
      face('+X', 5, 1, 3, 7),
      face('-X', 0, 4, 6, 2),
      face('+Y', 6, 7, 3, 2),
      face('-Y', 0, 1, 5, 4),
      face('+Z', 4, 5, 7, 6),
      face('-Z', 1, 0, 2, 3),
    ],
  })
}

// The vector area is translation-invariant and independent of fan triangulation.
function doubleArea(solid: Solid, face: SolidFace) {
  const { vertices: v } = solid
  const ids = face.vertices
  const a = v[ids[0]]
  let sum: XYZ = [0, 0, 0]
  for (let i = 2; i < ids.length; i++) {
    sum = add(sum, cross(minus(v[ids[i - 1]], a), minus(v[ids[i]], a)))
  }
  return sum
}

/** Compute a local unit normal from the winding, ignoring shading normals. */
export function faceNormal(solid: Solid, face: SolidFace): XYZ {
  return normalized3(doubleArea(solid, face)) ?? invalidShape('degenerateFace')
}

/** Measure a planar face in square metres in its local coordinate system. */
export function faceArea(solid: Solid, face: SolidFace) {
  return Math.hypot(...doubleArea(solid, face)) / 2
}

/** Signed volume in cubic metres, for closed oriented solids. Validate an external solid first. */
export function solidVolume(solid: Solid) {
  const origin = solid.vertices[0]
  return solid.faces.reduce(
    (sum, face) =>
      sum + dot(minus(solid.vertices[face.vertices[0]], origin), doubleArea(solid, face)) / 6,
    0,
  )
}

export type Topology = Readonly<{
  vertices: readonly Readonly<{ key: ElementKey; position: XYZ }>[]
  edges: readonly Readonly<{
    key: ElementKey
    vertices: readonly [number, number]
    corners: readonly number[]
  }>[]
  faces: readonly SolidFace[]
  corners: readonly Readonly<{ face: number; vertex: number; edge: number; uv: CornerUV }>[]
}>

export const vertexKey = (solid: Solid, i: number): ElementKey =>
  solid.vertexKeys?.[i] ?? ['vertex', String(i)]
export function edgeKey(solid: Solid, a: number, b: number): ElementKey {
  const [x, y] = [vertexKey(solid, a), vertexKey(solid, b)]
  return JSON.stringify(x) < JSON.stringify(y) ? ['edge', x, y] : ['edge', y, x]
}

/** Enumerate each edge once by its endpoint indices. Positions and per-corner UVs do not weld vertices. */
export function inspectTopology(solid: Solid): Topology {
  const edges: { key: ElementKey; vertices: [number, number]; corners: number[] }[] = []
  const corners: { face: number; vertex: number; edge: number; uv: CornerUV }[] = []
  const indices = new Map<string, number>()
  const vertices = solid.vertices.map((position, i) => ({ key: vertexKey(solid, i), position }))
  solid.faces.forEach(({ vertices: loop, uv }, face) => {
    loop.forEach((vertex, i) => {
      const to = loop[(i + 1) % loop.length]
      const ends: [number, number] = vertex < to ? [vertex, to] : [to, vertex]
      const name = ends.join('/')
      let edge = indices.get(name)
      if (edge === undefined) {
        edge = edges.length
        indices.set(name, edge)
        edges.push({ key: edgeKey(solid, ...ends), vertices: ends, corners: [] })
      }
      edges[edge].corners.push(corners.length)
      corners.push({ face, vertex, edge, uv: uv[i] })
    })
  })
  return { vertices, edges, corners, faces: solid.faces }
}
