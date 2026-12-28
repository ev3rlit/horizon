import { checkIntersections } from './geometry-contact.js'
import type { Solid } from './solid.js'
import type { XYZ } from './schema.js'
import { cross, dot, minus, faceArea, inspectTopology, invalidShape, solidVolume } from './topology.js'

function checkFaces(solid: Solid) {
  if (!solid.faces.length) invalidShape('emptyShape', ['faces'])
  const vertexKeys = new Set<string>()
  if (solid.vertexKeys && solid.vertexKeys.length !== solid.vertices.length)
    invalidShape('vertexKeys', ['vertexKeys'])
  solid.vertices.forEach((point, i) => {
    if (point.length !== 3 || !point.every(Number.isFinite)) invalidShape('vertex', ['vertices', i])
    if (solid.vertexKeys) {
      const key = JSON.stringify(solid.vertexKeys[i])
      if (vertexKeys.has(key)) invalidShape('duplicateKey', ['vertexKeys', i])
      vertexKeys.add(key)
    }
  })
  const keys = new Set<string>()
  const loops = new Set<string>()
  solid.faces.forEach((face, i) => {
    const key = JSON.stringify(face.key)
    const path = ['faces', i]
    if (keys.has(key)) invalidShape('duplicateKey', [...path, 'key'])
    keys.add(key)
    const loop = face.vertices
    if (loop.length < 3 || new Set(loop).size !== loop.length) invalidShape('degenerateFace', path)
    const connectivity = [...loop].sort((a, b) => a - b).join('/')
    if (loops.has(connectivity)) invalidShape('duplicateFace', path)
    loops.add(connectivity)
    if (face.uv.length !== loop.length) invalidShape('uv', [...path, 'uv'])
    const { cornerNormals, chart } = face
    if (
      cornerNormals !== undefined &&
      (!Array.isArray(cornerNormals) ||
        cornerNormals.length !== loop.length ||
        cornerNormals.some(
          (n) =>
            !Array.isArray(n) ||
            n.length !== 3 ||
            !n.every(Number.isFinite) ||
            Math.abs(Math.hypot(...n) - 1) > 1e-6,
        ))
    )
      invalidShape('cornerData', [...path, 'cornerNormals'])
    if (
      chart !== undefined &&
      (!chart ||
        typeof chart.source !== 'string' ||
        !chart.source ||
        typeof chart.patch !== 'string' ||
        !chart.patch ||
        !Array.isArray(chart.parameters) ||
        chart.parameters.length !== loop.length ||
        chart.parameters.some(
          (pair) =>
            !Array.isArray(pair) ||
            pair.length !== 2 ||
            !pair.every((x) => Number.isFinite(x) && x >= 0 && x <= 1),
        ))
    )
      invalidShape('cornerData', [...path, 'chart'])
    loop.forEach((index, j) => {
      if (!Number.isInteger(index) || index < 0 || index >= solid.vertices.length)
        invalidShape('index', [...path, 'vertices', j])
      const uv = face.uv[j]
      if (uv.length !== 2 || !uv.every(Number.isFinite)) invalidShape('uv', [...path, 'uv', j])
    })
    const area = faceArea(solid, face)
    if (!(area > 0 && Number.isFinite(area))) invalidShape('degenerateFace', path)
  })
}

function connected(start: number, neighbors: Map<number, number[]>) {
  const found = new Set([start])
  for (const face of found) for (const next of neighbors.get(face) ?? []) found.add(next)
  return found
}

function join(graph: Map<number, number[]>, a: number, b: number) {
  for (const [u, v] of [
    [a, b],
    [b, a],
  ]) {
    if (!graph.has(u)) graph.set(u, [])
    graph.get(u)!.push(v)
  }
}

/** Test a point away from all faces. The absolute solid angle is 4π inside and 0 outside. */
export function contains(shell: Solid, point: XYZ) {
  let angle = 0
  for (const face of shell.faces) {
    const vectors = face.vertices.map((index) => minus(shell.vertices[index], point))
    const a = vectors[0],
      x = Math.hypot(...a)
    for (let j = 2; j < vectors.length; j++) {
      const b = vectors[j - 1],
        c = vectors[j]
      const y = Math.hypot(...b),
        z = Math.hypot(...c)
      angle +=
        2 * Math.atan2(dot(a, cross(b, c)), x * y * z + dot(a, b) * z + dot(b, c) * x + dot(c, a) * y)
    }
  }
  return Math.abs(angle) > 2 * Math.PI
}

/** Check oriented edge incidence and connected vertex fans without testing spatial contacts. */
export function inspectManifold(solid: Solid, requireClosed = false) {
  checkFaces(solid)
  const topology = inspectTopology(solid)
  let closed = true
  const around = new Map<number, Map<number, number[]>>()
  const shells = new Map<number, number[]>()
  for (const { vertex, face } of topology.corners) {
    if (!around.has(vertex)) around.set(vertex, new Map())
    around.get(vertex)!.set(face, [])
  }
  topology.edges.forEach((edge, i) => {
    const [a, b] = edge.corners.map((index) => topology.corners[index])
    if (edge.corners.length > 2) invalidShape('nonManifoldEdge', ['edges', i])
    if (!b) {
      closed = false
      if (requireClosed) invalidShape('openBoundary', ['edges', i])
      return
    }
    if (a.vertex === b.vertex) invalidShape('winding', ['edges', i])
    for (const vertex of edge.vertices) join(around.get(vertex)!, a.face, b.face)
    join(shells, a.face, b.face)
  })
  // A pair of closed shells joined only at one vertex passes an edge-only test.
  for (const [vertex, fan] of around) {
    const first = fan.keys().next().value!
    if (connected(first, fan).size !== fan.size) invalidShape('nonManifoldVertex', ['vertices', vertex])
  }
  return { closed, shells }
}

/** Check outward winding of closed components, alternating signs on nested cavities. */
export function checkShells(solid: Solid, shells: Map<number, number[]>) {
  const components: Solid[] = []
  const seen = new Set<number>()
  for (const first of shells.keys()) {
    if (seen.has(first)) continue
    const shell = connected(first, shells)
    const faces = [...shell].map((i) => solid.faces[i])
    components.push({ ...solid, faces })
    for (const i of shell) seen.add(i)
  }
  for (const shell of components) {
    const point = solid.vertices[shell.faces[0].vertices[0]]
    const depth = components.filter((other) => other !== shell && contains(other, point)).length
    const volume = solidVolume(shell) * (depth % 2 ? -1 : 1)
    if (!(volume > 0 && Number.isFinite(volume)))
      invalidShape('winding', ['faces', solid.faces.indexOf(shell.faces[0])])
  }
}

/** Check convex planar faces, edge and vertex incidence, orientation and intersections.
 * Use surface for open sheets or disconnected UV seams. No coordinates are welded. */
export function validateSolid(solid: Solid, usage: 'solid' | 'surface' = 'solid'): void {
  const closed = usage === 'solid'
  const { shells } = inspectManifold(solid, closed)
  checkIntersections(solid, closed)
  if (closed) checkShells(solid, shells)
}
