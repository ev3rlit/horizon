import { z } from 'zod'
import { fail } from '../../ir/fault'
import { add, subtract, scaleVector as scale, cross, dot, normalize } from '../../scene/math'
import type { Vec3 as V } from '../../scene/types'
import type { MaterialTile } from './bake'

const position = z.tuple([z.number(), z.number(), z.number()]).readonly()
const index = z.int().nonnegative()
const face = z.tuple([index, index, index]).readonly()
const uv = z.tuple([z.number(), z.number()]).readonly()
export const opticalMeshSchema = z.strictObject({
  kind: z.literal('mesh'),
  positionsM: z.array(position).min(3).max(262144).readonly(),
  triangles: z.array(face).min(1).max(524288).readonly(),
})
export const occluderSchema = z.strictObject({
  id: z.string().min(1),
  centerM: position,
  shape: opticalMeshSchema,
  cutout: z
    .strictObject({
      input: z.string().min(1),
      uv: z.array(uv).max(262144).readonly(),
      cutoff: z.number().positive().max(1),
    })
    .optional(),
})
type Mesh = z.output<typeof opticalMeshSchema>
type Blocker = z.output<typeof occluderSchema>
type Face = z.output<typeof face>
type Triangle = { index: number; vertices: Face; a: V; b: V; c: V; normal: V }
type Contact = { distanceM: number; normal: V; triangle: number; weights: V }
type Box = { low: number[]; high: number[] } & ({ children: Box[] } | { faces: Triangle[] })
const bad = (message: string) => fail('material.mesh', ['triangles'], message, {}, 'validation')
export const rayEpsilon = 1e-9

// Check oriented edge pairs AND one connected fan per vertex. A pair of closed pieces
// touching only at a vertex is not a valid optical boundary.
function validateClosed(faces: Triangle[], positions: readonly V[]) {
  const links = new Map<number, Map<number, number>>()
  const edges = new Set<number>()
  const pitch = positions.length
  for (const { vertices } of faces) {
    for (let i = 0; i < 3; i++) {
      const u = vertices[i],
        v = vertices[(i + 1) % 3],
        w = vertices[(i + 2) % 3]
      const key = u * pitch + v
      if (edges.has(key)) bad('Duplicate directed edge. Weld the boundary and check its orientation.')
      edges.add(key)
      if (!links.has(u)) links.set(u, new Map())
      links.get(u)!.set(v, w)
    }
  }
  for (const [u, fan] of links) {
    const start = fan.keys().next().value!
    let current = start,
      n = 0
    do {
      if (!edges.has(current * pitch + u) || !fan.has(current) || ++n > fan.size)
        bad('An optical region needs a closed, oriented shell.')
      current = fan.get(current)!
    } while (current !== start)
    if (n !== fan.size) bad('The boundary has a non-manifold vertex.')
  }
  // Center the signed-volume sum locally, so a translated narrow vessel remains valid.
  const components = new Map<number, number>()
  let piece = 0
  for (const key of links.keys()) {
    if (components.has(key)) continue
    const todo = [key]
    while (todo.length) {
      const i = todo.pop()!
      if (components.has(i)) continue
      components.set(i, piece)
      for (const v of links.get(i)!.keys()) todo.push(v)
    }
    piece++
  }
  const origin: V[] = [],
    signed = Array<number>(piece).fill(0),
    sum = signed.slice()
  for (const f of faces) {
    const i = components.get(f.vertices[0])!,
      q = (origin[i] ??= f.a)
    const value = dot(subtract(f.a, q), cross(subtract(f.b, q), subtract(f.c, q)))
    signed[i] += value
    sum[i] += Math.abs(value)
  }
  if (signed.some((s, i) => !Number.isFinite(s) || Math.abs(s) <= 1e-12 * sum[i]))
    bad('The optical shell has no measurable volume.')
}
function partition(triangles: Triangle[]): Box {
  const low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity]
  for (const f of triangles)
    for (let k = 0; k < 3; k++) {
      low[k] = Math.min(low[k], f.a[k], f.b[k], f.c[k])
      high[k] = Math.max(high[k], f.a[k], f.b[k], f.c[k])
    }
  if (triangles.length <= 6) return { low, high, faces: triangles }
  const span = high.map((x, i) => x - low[i]),
    axis = span.indexOf(Math.max(...span))
  const center = (f: Triangle) => f.a[axis] + f.b[axis] + f.c[axis]
  triangles.sort((a, b) => center(a) - center(b) || a.index - b.index)
  const half = triangles.length >> 1
  return { low, high, children: [partition(triangles.slice(0, half)), partition(triangles.slice(half))] }
}
export function compileOpticalMesh(mesh: Mesh, closed: boolean) {
  const { positionsM: v, triangles } = mesh
  const faces = triangles.map((vertices, index) => {
    const [a, b, c] = vertices.map((i) => v[i])
    if (!a || !b || !c) bad('Triangle index exceeds the position count.')
    const normal = cross(subtract(b, a), subtract(c, a))
    const area = Math.hypot(...normal)
    if (!(area > 0 && Number.isFinite(area))) bad('Degenerate triangle.')
    return { vertices, a, b, c, index, normal: normalize(normal) }
  })
  if (closed) validateClosed(faces, v)
  const root = partition(faces)
  function contacts(origin: V, d: V, limit = Infinity, minimum = rayEpsilon) {
    const hits: Contact[] = []
    // Project the common vertices once into the ray's dominant-axis coordinates.
    // Opposite half-edges evaluate opposite signs, including hits along a diagonal.
    const abs = d.map(Math.abs)
    const z = abs.indexOf(Math.max(...abs)),
      x = (z + 1) % 3,
      y = (z + 2) % 3
    const sx = d[x] / d[z],
      sy = d[y] / d[z]
    function visit(node: Box) {
      let enter = minimum,
        exit = limit
      for (let i = 0; i < 3; i++) {
        const a = node.low[i] - origin[i],
          b = node.high[i] - origin[i]
        if (!d[i]) {
          if (a > 0 || b < 0) return
        } else {
          const p = a / d[i],
            q = b / d[i]
          enter = Math.max(enter, Math.min(p, q))
          exit = Math.min(exit, Math.max(p, q))
          if (enter > exit * (1 + 8 * Number.EPSILON)) return
        }
      }
      if ('children' in node) {
        for (const part of node.children) visit(part)
        return
      }
      for (const f of node.faces) {
        const a = subtract(f.a, origin),
          b = subtract(f.b, origin),
          c = subtract(f.c, origin)
        const ax = a[x] - sx * a[z],
          ay = a[y] - sy * a[z],
          bx = b[x] - sx * b[z],
          by = b[y] - sy * b[z],
          cx = c[x] - sx * c[z],
          cy = c[y] - sy * c[z]
        const u = bx * cy - by * cx,
          w = ax * by - ay * bx,
          t = cx * ay - cy * ax
        if (Math.min(u, t, w) < 0 && Math.max(u, t, w) > 0) continue
        const det = u + t + w
        if (!det) continue
        const distanceM = (u * a[z] + t * b[z] + w * c[z]) / (d[z] * det)
        if (distanceM > minimum && distanceM < limit)
          hits.push({
            distanceM,
            triangle: f.index,
            weights: [u / det, t / det, w / det],
            normal: f.normal,
          })
      }
    }
    visit(root)
    return hits.sort((a, b) => a.distanceM - b.distanceM || a.triangle - b.triangle)
  }
  const probes = [
    normalize([0.73681, 0.129874, 0.492381]),
    normalize([-0.39841, 0.574871, 0.713]),
    normalize([0.3077, -0.1837, 0.93]),
  ]
  function inside(p: V) {
    if (root.low.some((x, i) => p[i] < x || p[i] > root.high[i])) return false
    for (const direction of probes) {
      const hits = contacts(p, direction, Infinity, 0)
      if (hits.every((h) => Math.min(...h.weights) > 1e-10)) return !!(hits.length % 2)
    }
    // The fallback uses winding for the rare ray that lands on edges in all projections.
    let winding = 0
    for (const f of faces) {
      const a = normalize(subtract(f.a, p)),
        b = normalize(subtract(f.b, p)),
        c = normalize(subtract(f.c, p))
      winding += 2 * Math.atan2(dot(a, cross(b, c)), 1 + dot(a, b) + dot(b, c) + dot(c, a))
    }
    return Math.abs(Math.round(winding / (4 * Math.PI))) % 2 === 1
  }
  return { inside, contacts }
}

/** An opaque triangle shell may have apertures cut by a graph's coverage channel.
 * All coordinates are in metres, with top-row-first repeating UV coordinates. */
export type MaterialOccluder = z.output<typeof occluderSchema>
export type MaterialCoverageInputs = Readonly<Record<string, MaterialTile>>
export function compileMaterialVisibility(
  spec: readonly MaterialOccluder[],
  inputs: MaterialCoverageInputs = {},
) {
  const list = z.array(occluderSchema).max(32).parse(spec)
  if (new Set(list.map((o) => o.id)).size !== list.length) bad('Duplicate occluder id.')
  const blockers = list.map(({ id, centerM, shape, cutout }: Blocker) => {
    const mesh = compileOpticalMesh(shape, false)
    const source = cutout && Object.hasOwn(inputs, cutout.input) ? inputs[cutout.input] : undefined
    if (
      cutout &&
      (!source ||
        cutout.uv.length !== shape.positionsM.length ||
        source.x ||
        source.y ||
        !Number.isSafeInteger(source.width) ||
        !Number.isSafeInteger(source.height) ||
        source.width < 1 ||
        source.height < 1 ||
        source.planes[0]?.length !== 4 * source.width * source.height)
    )
      bad('Bind a complete coverage tile and one UV per position.')
    const alpha =
      source &&
      Float32Array.from({ length: source.width * source.height }, (_, i) => source.planes[0][4 * i + 3])
    if (alpha?.some((a) => !(a >= 0 && a <= 1))) bad('Invalid aperture coverage.')
    const size = [source?.width ?? 1, source?.height ?? 1]
    function covered(hit: Contact) {
      if (!cutout || !alpha) return true
      const indices = shape.triangles[hit.triangle]
      const at = (k: number) => {
        const q = indices.reduce((s, j, i) => s + cutout.uv[j][k] * hit.weights[i], 0)
        return Math.min(size[k] - 1, Math.floor((q - Math.floor(q)) * size[k]))
      }
      return alpha[at(1) * size[0] + at(0)] >= cutout.cutoff
    }
    return { id, centerM, mesh, covered }
  })
  return (originM: V, direction: V, distanceM = Infinity) => {
    if (
      !(distanceM > 0) ||
      !originM.every(Number.isFinite) ||
      !direction.every(Number.isFinite) ||
      !(Math.hypot(...direction) > 0)
    )
      bad('Expected a nonzero finite ray and positive light distance.')
    const d = normalize(direction)
    let found: { id: string; distanceM: number; atM: V; triangle: number } | undefined
    for (const b of blockers) {
      const hit = b.mesh
        .contacts(subtract(originM, b.centerM), d, found?.distanceM ?? distanceM)
        .find(b.covered)
      if (hit)
        found = {
          id: b.id,
          distanceM: hit.distanceM,
          atM: add(originM, scale(d, hit.distanceM)),
          triangle: hit.triangle,
        }
    }
    return found
  }
}
