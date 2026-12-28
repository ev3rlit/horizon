import {
  add,
  directions,
  dot,
  mul,
  reject,
  sub,
  unit,
  type Geometry,
  type Vector,
} from '../geometry/index.js'
import { bevelBox, extrudeFace, insetFace } from '../modeling/edits.js'
import { faceNormal } from '../modeling/topology.js'
import type { Solid, SolidFace } from '../modeling/solid.js'
import { validateSolid } from '../modeling/quality.js'
import { bind, count, next, positive } from './modifier-mesh.js'
import { triangles } from './analysis-solid.js'
import type { Shape } from './geometry-mesh.js'

// Keep faces convex while in the Solid kernel. Retain per-corner UV islands
// when converting the planar pieces back to indexed triangles.
function tessellate(g: Geometry, solid: Solid, op: string): Shape {
  const corners: number[] = [],
    uv: Vector[] = [],
    faceKeys: string[] = []
  for (const face of solid.faces) {
    for (let i = 2; i < face.vertices.length; i++) {
      faceKeys.push(JSON.stringify([face.key, i - 2]))
      for (const k of [0, i - 1, i]) {
        corners.push(face.vertices[k])
        uv.push(face.uv[k])
      }
    }
  }
  return directions(
    next(g, op, {
      positions: solid.vertices,
      corners,
      uv,
      faceKeys,
      pointKeys: solid.vertexKeys?.map((k) => JSON.stringify(k)),
    }),
  )
}

export function editFace(
  source: Geometry,
  face: number | string,
  distance: number,
  op: 'inset' | 'extrude',
) {
  const g = bind(source)
  const index = typeof face === 'string' ? g.faceKeys.indexOf(face) : face
  if (!Number.isSafeInteger(index) || index < 0 || index >= g.faceKeys.length) reject('modifier.face')
  const solid = triangles(g)
  const edit = op === 'inset' ? insetFace : extrudeFace
  return tessellate(g, edit(solid, solid.faces[index], op, distance).solid, op + ':' + index)
}

// Recover the original six rectangular patches by cancelling their internal
// diagonals. No axis alignment is assumed, and unrelated surfaces are rejected.
function patches(g: Geometry): Solid {
  const src = triangles(g)
  if (src.vertices.length !== 8 || src.faces.length !== 12) reject('modifier.box')
  validateSolid(src)
  const groups: { normal: Vector; faces: SolidFace[] }[] = []
  for (const f of src.faces) {
    const normal = faceNormal(src, f)
    const pair = groups.find((group) => dot(group.normal, normal) > 1 - 1e-10)
    if (pair) pair.faces.push(f)
    else groups.push({ normal, faces: [f] })
  }
  if (groups.length !== 6) reject('modifier.box')
  const faces = groups.map(({ faces: pair }) => {
    if (pair.length !== 2) reject('modifier.box')
    const loop = pair.flatMap((face, i) =>
      face.vertices.flatMap((a, j) => {
        const b = face.vertices[(j + 1) % 3]
        return pair[1 - i].vertices.includes(a) && pair[1 - i].vertices.includes(b)
          ? []
          : [{ a, b, uv: face.uv[j] }]
      }),
    )
    if (loop.length !== 4) reject('modifier.box')
    const ordered = [loop[0]]
    for (let i = 1; i < 4; i++) {
      const next = loop.find((item) => item.a === ordered[i - 1].b)
      if (!next) reject('modifier.box')
      ordered.push(next)
    }
    return { key: pair[0].key, vertices: ordered.map((e) => e.a), uv: ordered.map((e) => e.uv) }
  })
  return { ...src, faces }
}

// A flat bevel contains a rectangle for each edge and a triangle for each
// original corner. Lift those local patches onto the cylinder/spherical octant
// of the requested radius. Adjacent patches share canonical edge samples.
function rounded(g: Geometry, solid: Solid, radius: number, segments: number) {
  const positions: Vector[] = [],
    normals: Vector[] = [],
    uv: Vector[] = [],
    corners: number[] = []
  const indices = new Map<string, number>()
  const axes: Vector[] = []
  for (const f of solid.faces.slice(0, 6)) {
    const n = faceNormal(solid, f)
    for (const v of f.vertices) axes[v] = n
  }
  const centres = solid.vertices.map((p, i) => sub(p, mul(axes[i], radius)))
  for (const [face, f] of solid.faces.entries()) {
    function point(weights: number[]) {
      const parts = weights.map((w, i) => ({ v: f.vertices[i], w })).filter((p) => p.w > 0)
      const key = parts
        .sort((a, b) => a.v - b.v)
        .map(({ v, w }) => v + '/' + w)
        .join(':')
      const blend = (rows: Vector[]) =>
        parts.reduce((sum, { v, w }) => add(sum, mul(rows[v], w / segments)), [0, 0, 0])
      const normal = unit(blend(axes))
      let id = indices.get(key)
      if (id === undefined) {
        id = positions.push(add(blend(centres), mul(normal, radius))) - 1
        indices.set(key, id)
      }
      const coord = weights.reduce((sum, w, i) => add(sum, mul(f.uv[i], w / segments)), [0, 0])
      return { id, normal, coord }
    }
    function triangle(...vertices: ReturnType<typeof point>[]) {
      for (const { id, normal, coord } of vertices) {
        corners.push(id)
        normals.push(normal)
        uv.push(coord)
      }
    }
    const n = segments
    if (face < 6) {
      const [a, b, c, d] = f.vertices.map((_, i) => point(f.vertices.map((_, j) => (i === j ? n : 0))))
      triangle(a, b, c)
      triangle(a, c, d)
    } else if (f.vertices.length === 4) {
      // bevelBox orders a strip along a complete old edge, then across it.
      const left = (i: number) => point([n - i, 0, 0, i])
      const right = (i: number) => point([0, n - i, i, 0])
      for (let i = 0; i < n; i++) {
        triangle(left(i), right(i), right(i + 1))
        triangle(left(i), right(i + 1), left(i + 1))
      }
    } else {
      const at = (i: number, j: number) => point([n - i - j, i, j])
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n - i; j++) {
          triangle(at(i, j), at(i + 1, j), at(i, j + 1))
          if (i + j < n - 1) triangle(at(i + 1, j), at(i + 1, j + 1), at(i, j + 1))
        }
    }
  }
  return next(g, 'fillet:' + segments, { positions, normals, corners, uv })
}

export function boxEdges(source: Geometry, distance: number, segments: number) {
  positive(distance)
  count(segments, 128)
  const g = bind(source)
  const solid = bevelBox(patches(g), 'edge', distance)
  return segments === 1 ? tessellate(g, solid, 'bevel') : rounded(g, solid, distance, segments)
}
