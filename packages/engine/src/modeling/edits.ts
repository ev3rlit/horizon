import { freeze } from '../declarations.js'
import { normalized3 } from '../direction.js'
import { validateSolid } from './quality.js'
import type { XYZ } from './schema.js'
import type { CornerUV, ElementKey, Solid, SolidFace } from './solid.js'
import {
  add,
  cross,
  dot,
  edgeKey,
  faceNormal,
  inspectTopology,
  invalidShape,
  minus,
  times,
  vertexKey,
} from './topology.js'

function checkEdit(input: Solid, distance: number) {
  if (!(distance > 0 && Number.isFinite(distance))) invalidShape('distance', ['distance'])
  validateSolid(input)
}

function unit(v: XYZ) {
  return normalized3(v) ?? invalidShape('collapsedFace', ['distance'])
}

// Match the display fan's piecewise linear UV patch, including at a diagonal.
// A seam has two different source faces and is sampled independently on each.
function uvAt(input: Solid, face: SolidFace, p: XYZ, normal: XYZ): CornerUV {
  const [a, ...rest] = face.vertices.map((i) => input.vertices[i])
  const delta = minus(p, a)
  for (let i = 1; i < rest.length; i++) {
    const u = minus(rest[i - 1], a),
      v = minus(rest[i], a)
    const area = dot(normal, cross(u, v))
    const x = dot(normal, cross(delta, v)) / area
    const y = dot(normal, cross(u, delta)) / area
    if (Math.min(x, y, 1 - x - y) < -1e-9) continue
    const blend = (j: number) => face.uv[0][j] * (1 - x - y) + face.uv[i][j] * x + face.uv[i + 1][j] * y
    return [blend(0), blend(1)]
  }
  return invalidShape('collapsedFace', ['distance'])
}

// Intersect neighboring inward offset lines. Reject the first edge collapse
// rather than silently changing connectivity or handing off a reversed loop.
function insetLoop(input: Solid, face: SolidFace, distance: number) {
  const normal = faceNormal(input, face)
  const points = face.vertices.map((i) => input.vertices[i])
  const edges = points.map((p, i) => minus(points[(i + 1) % points.length], p))
  const inside = edges.map((dir) => unit(cross(normal, dir)))
  const positions = points.map((point, i) => {
    const a = inside.at(i - 1)!,
      b = inside[i]
    return add(point, times(add(a, b), distance / (1 + dot(a, b))))
  })
  positions.forEach((p, i) => {
    const remaining = minus(positions[(i + 1) % points.length], p)
    if (!(dot(remaining, edges[i]) > 1e-10 * dot(edges[i], edges[i])))
      invalidShape('collapsedFace', ['distance'])
  })
  return { positions, uv: positions.map((p) => uvAt(input, face, p, normal)) }
}

// New side walls and bevels receive a local planar projection in metres.
function projection(vertices: readonly XYZ[], loop: readonly number[]): CornerUV[] {
  const p = loop.map((i) => vertices[i])
  const u = unit(minus(p[1], p[0]))
  const v = cross(unit(cross(u, minus(p[2], p[0]))), u)
  return p.map((point) => [dot(minus(point, p[0]), u), dot(minus(point, p[0]), v)])
}

function material(faces: readonly SolidFace[]) {
  const name = faces[0].material
  if (faces.some((f) => f.material !== name)) invalidShape('materialConflict')
  return name === undefined ? {} : { material: name }
}

/** Cut all twelve edges of a rectangular box with flat strips and triangular junctions.
 * Each original face keeps its key. Incident materials must agree. */
export function bevelBox(input: Solid, id: string, distance: number, newFaceRole?: string): Solid {
  checkEdit(input, distance)
  const { faces, edges, corners } = inspectTopology(input)
  if (
    input.vertices.length !== 8 ||
    edges.length !== 12 ||
    faces.length !== 6 ||
    faces.some((f) => f.vertices.length !== 4)
  )
    invalidShape('bevelShape', ['input'])
  const vertices: XYZ[] = [],
    vertexKeys: ElementKey[] = []
  const junctions = input.vertices.map(() => [] as number[])
  const retained = faces.map((face) => {
    const { positions, uv } = insetLoop(input, face, distance)
    const loop = positions.map((p, i) => {
      const old = face.vertices[i]
      const v = vertices.push(p) - 1
      junctions[old].push(v)
      vertexKeys.push([id, 'vertex', face.key, vertexKey(input, old)])
      return v
    })
    return { ...face, vertices: loop, uv }
  })
  const cornerIndex = (face: number, v: number) =>
    retained[face].vertices[faces[face].vertices.indexOf(v)]
  function facet(output: string, parent: ElementKey, loop: number[], source: SolidFace[]): SolidFace {
    return {
      key: [id, output, parent],
      parents: [parent],
      vertices: loop,
      uv: projection(vertices, loop),
      ...(newFaceRole && { role: newFaceRole }),
      ...material(source),
    }
  }
  const strips = edges.map((edge) => {
    const [{ face: a, vertex: i }, { face: b, vertex: j }] = edge.corners.map((k) => corners[k])
    if (Math.abs(dot(faceNormal(input, faces[a]), faceNormal(input, faces[b]))) > 1e-9)
      invalidShape('bevelShape', ['input'])
    const loop = [cornerIndex(a, j), cornerIndex(a, i), cornerIndex(b, i), cornerIndex(b, j)]
    return facet('bevel', edge.key, loop, [faces[a], faces[b]])
  })
  const ends = junctions.map((loop, i) => {
    if (loop.length !== 3) invalidShape('bevelShape', ['input'])
    const [a, b, c] = loop.map((v) => vertices[v])
    if (dot(cross(minus(b, a), minus(c, a)), minus(input.vertices[i], a)) < 0) loop.reverse()
    return facet(
      'junction',
      vertexKey(input, i),
      loop,
      faces.filter((f) => f.vertices.includes(i)),
    )
  })
  const solid = { vertices, vertexKeys, faces: [...retained, ...strips, ...ends] }
  validateSolid(solid)
  return freeze(structuredClone(solid))
}

function replaceFace(
  input: Solid,
  face: SolidFace,
  id: string,
  distance: number,
  mode: 'inset' | 'extrude',
  newFaceRole?: string,
) {
  checkEdit(input, distance)
  if (!input.faces.includes(face)) invalidShape('selectionOwner', ['faces'])
  const inset = mode === 'inset'
  const normal = faceNormal(input, face)
  const { positions, uv } = inset
    ? insetLoop(input, face, distance)
    : {
        positions: face.vertices.map((i) => add(input.vertices[i], times(normal, distance))),
        uv: face.uv,
      }
  const vertices = [...input.vertices, ...positions]
  const vertexKeys = input.vertices.map((_, i) => vertexKey(input, i))
  const loop = face.vertices.map((before, i) => {
    vertexKeys.push([id, 'vertex', face.key, vertexKey(input, before)])
    return input.vertices.length + i
  })
  const center: SolidFace = {
    ...face,
    key: [id, inset ? 'inner' : 'cap', face.key],
    parents: [face.key],
    vertices: loop,
    uv,
  }
  const surrounding = face.vertices.map((a, i): SolidFace => {
    const j = (i + 1) % loop.length
    const b = face.vertices[j]
    const parent = edgeKey(input, a, b)
    const strip = [a, b, loop[j], loop[i]]
    return {
      key: [id, inset ? 'rim' : 'sides', face.key, parent],
      parents: [face.key, parent],
      vertices: strip,
      ...(newFaceRole && { role: newFaceRole }),
      ...material([face]),
      uv: inset ? [face.uv[i], face.uv[j], uv[j], uv[i]] : projection(vertices, strip),
    }
  })
  const solid: Solid = {
    vertices,
    vertexKeys,
    faces: input.faces.flatMap((old) => (old === face ? [center, ...surrounding] : [old])),
  }
  validateSolid(solid)
  const output = { solid, center, surrounding }
  // A frozen root does not imply ownership of the original vertices or corner data.
  return freeze(structuredClone(output))
}

/** Offset the edges of one convex face in metres and return its inner face and rim. */
export function insetFace(
  input: Solid,
  face: SolidFace,
  id: string,
  distance: number,
  rimRole?: string,
) {
  const {
    solid,
    center: inner,
    surrounding: rim,
  } = replaceFace(input, face, id, distance, 'inset', rimRole)
  return { solid, inner, rim }
}

/** Lift one convex face outwards in metres. The cap consumes the original face. */
export function extrudeFace(
  input: Solid,
  face: SolidFace,
  id: string,
  distance: number,
  wallRole?: string,
) {
  const {
    solid,
    center: cap,
    surrounding: sides,
  } = replaceFace(input, face, id, distance, 'extrude', wallRole)
  return { solid, cap, sides }
}
