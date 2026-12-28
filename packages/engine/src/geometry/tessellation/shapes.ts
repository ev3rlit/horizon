import { add, axisRotation, cross, dot, normalize, rotate, scaleVector, subtract } from './math.js'
import { deriveTangents } from './meshes.js'
import type { Mesh, Quaternion, Vec3 } from './types.js'
import { fault } from './fault.js'

/** Meshes made of outlines, surfaces given by a function, and other meshes. */

export type Point2 = readonly [number, number]

const refuse = (id: string, name: string, message: string) => fault('meshOption', [id, name], message)
const minus = (a: Point2, b: Point2): Point2 => [a[0] - b[0], a[1] - b[1]]
const turn = (a: Point2, b: Point2) => a[0] * b[1] - a[1] * b[0]
const unit = (a: Point2): Point2 => {
  const length = Math.hypot(...a) || 1
  return [a[0] / length, a[1] / length]
}

/** Replaces the corners of an outline by arcs. Corners with short sides get a smaller radius. */
export function roundOutline(points: readonly Point2[], radius: number, steps = 3): Point2[] {
  if (!(radius >= 0)) throw refuse('outline', 'radius', 'Expected a number that is not negative.')
  if (!(Number.isInteger(steps) && steps >= 1))
    throw refuse('outline', 'steps', 'Expected a positive integer.')
  return points.flatMap((corner, i): Point2[] => {
    const [before, after] = [points.at(i - 1)!, points[(i + 1) % points.length]]
    const [a, b] = [unit(minus(before, corner)), unit(minus(after, corner))]
    const half = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1]))) / 2
    const room =
      0.499 * Math.min(Math.hypot(...minus(before, corner)), Math.hypot(...minus(after, corner)))
    const reach = Math.min(radius / Math.tan(half), room)
    if (!(reach > 0) || Math.abs(turn(a, b)) < 1e-6) return [corner]
    const r = reach * Math.tan(half)
    const middle = unit([a[0] + b[0], a[1] + b[1]])
    const away = r / Math.sin(half)
    const centre: Point2 = [corner[0] + middle[0] * away, corner[1] + middle[1] * away]
    const from = minus([corner[0] + a[0] * reach, corner[1] + a[1] * reach], centre)
    const sweep = Math.sign(turn(b, a)) * (Math.PI - 2 * half)
    return Array.from({ length: steps + 1 }, (_, k): Point2 => {
      const [c, s] = [Math.cos((sweep * k) / steps), Math.sin((sweep * k) / steps)]
      return [centre[0] + from[0] * c - from[1] * s, centre[1] + from[0] * s + from[1] * c]
    })
  })
}

type Edge = Readonly<{ ends: readonly [Point2, Point2]; normals: readonly [Point2, Point2]; at: Point2 }>
/** Sides of an outline whose inside lies to the left. Corners flatter than `crease` are smooth. */
function edgesOf(points: readonly Point2[], closed: boolean, crease: number): Edge[] {
  const count = closed ? points.length : points.length - 1
  const flat = Array.from({ length: count }, (_, i) => {
    const [x, y] = unit(minus(points[(i + 1) % points.length], points[i]))
    return [y, -x] as Point2
  })
  const smooth = (i: number, j: number): Point2 => {
    const [own, other] = [flat[i], flat[closed ? (j + count) % count : j]]
    if (!other || own[0] * other[0] + own[1] * other[1] < Math.cos(crease)) return own
    return unit([own[0] + other[0], own[1] + other[1]])
  }
  let way = 0
  return flat.map((_, i) => {
    const ends = [points[i], points[(i + 1) % points.length]] as const
    const start = way
    way += Math.hypot(...minus(ends[1], ends[0]))
    return { ends, normals: [smooth(i, i - 1), smooth(i, i + 1)], at: [start, way] }
  })
}

/** Collects triangles. */
function builder() {
  const [positions, normals, uvs, indices]: number[][] = [[], [], [], []]
  return {
    vertex(position: Vec3, normal: Vec3, uv: Point2): number {
      positions.push(...position)
      normals.push(...normal)
      uvs.push(...uv)
      return positions.length / 3 - 1
    },
    /** Leaves out what has no area, as at the axis of a lathe. */
    triangle(a: number, b: number, c: number) {
      const p = [a, b, c].map((i) => positions.slice(i * 3, i * 3 + 3) as unknown as Vec3)
      const area = cross(subtract(p[1], p[0]), subtract(p[2], p[0]))
      if (Math.hypot(...area) > 1e-12) indices.push(a, b, c)
    },
    finish(id: string): Mesh {
      const mesh = {
        id,
        positions: new Float32Array(positions),
        normals: new Float32Array(normals),
        uvs: new Float32Array(uvs),
        indices: new Uint32Array(indices),
      }
      return { ...mesh, tangents: deriveTangents(mesh) }
    },
  }
}
function outline(id: string, points: readonly Point2[], least: number) {
  if (points.length < least || !points.flat().every(Number.isFinite))
    throw refuse(id, 'points', `Expected at least ${least} points with finite numbers.`)
}

/** Turns a profile of `[radius, height]` around the y axis. The inside lies to the left of the way
 * along the points, so the outer side runs upwards. */
export function latheMesh(
  id: string,
  options: Readonly<{
    points: readonly Point2[]
    segments?: number
    /** Joins the last point to the first, as for a ring. */
    closed?: boolean
    /** Edges sharper than this stay sharp, rad. */
    crease?: number
  }>,
): Mesh {
  const { points, segments = 32, closed = false, crease = 0.6 } = options
  outline(id, points, 2)
  if (!(Number.isInteger(segments) && segments >= 3))
    throw refuse(id, 'segments', 'Expected an integer from 3.')
  if (points.some(([r]) => r < 0)) throw refuse(id, 'points', 'A radius must not be negative.')
  const made = builder()
  for (const { ends, normals, at } of edgesOf(points, closed, crease)) {
    const rings = [0, 1].map((e) =>
      Array.from({ length: segments + 1 }, (_, i) => {
        const angle = ((i % segments) / segments) * 2 * Math.PI
        const [c, s] = [Math.cos(angle), -Math.sin(angle)]
        const [[r, y], [n, up]] = [ends[e], normals[e]]
        // Seen from outside, u runs to the right and v down.
        return made.vertex([r * c, y, r * s], [n * c, up, n * s], [i / segments, -at[e]])
      }),
    )
    for (let i = 0; i < segments; i++) {
      made.triangle(rings[0][i], rings[0][i + 1], rings[1][i + 1])
      made.triangle(rings[0][i], rings[1][i + 1], rings[1][i])
    }
  }
  return made.finish(id)
}

/** Cuts a simple polygon that runs counterclockwise into triangles (ear clipping, Meisters 1975). */
function triangulate(id: string, points: readonly Point2[]): number[] {
  const left = points.map((_, i) => i)
  const out: number[] = []
  while (left.length > 3) {
    const ear = left.findIndex((b, i) => {
      const [a, c] = [left.at(i - 1)!, left[(i + 1) % left.length]]
      const [p, q, r] = [points[a], points[b], points[c]]
      if (turn(minus(q, p), minus(r, q)) <= 1e-12) return false
      return left.every((k) => {
        const x = points[k]
        if (k === a || k === b || k === c) return true
        return !(
          turn(minus(q, p), minus(x, p)) >= 0 &&
          turn(minus(r, q), minus(x, q)) >= 0 &&
          turn(minus(p, r), minus(x, r)) >= 0
        )
      })
    })
    // Points on a straight line have no ear of their own and can simply go.
    const at =
      ear >= 0
        ? ear
        : left.findIndex((b, i) => {
            const [p, r] = [points[left.at(i - 1)!], points[left[(i + 1) % left.length]]]
            return Math.abs(turn(minus(points[b], p), minus(r, points[b]))) <= 1e-12
          })
    if (at < 0) throw refuse(id, 'points', 'The outline crosses itself or runs clockwise.')
    if (ear >= 0) out.push(left.at(at - 1)!, left[at], left[(at + 1) % left.length])
    left.splice(at, 1)
  }
  return [...out, ...left]
}

/** Profile at the bevel cap, shared by tessellation and operation validation. */
export function insetOutline(points: readonly Point2[], bevel: number) {
  return points.map((p, i): Point2 => {
    if (!bevel) return p
    const [a, b] = [unit(minus(p, points.at(i - 1)!)), unit(minus(points[(i + 1) % points.length], p))]
    // The mitre keeps the bevel equally wide on both sides of a corner.
    const [n, m]: Point2[] = [
      [-a[1], a[0]],
      [-b[1], b[0]],
    ]
    const reach = bevel / Math.max(1 + n[0] * m[0] + n[1] * m[1], 0.2)
    return [p[0] + (n[0] + m[0]) * reach, p[1] + (n[1] + m[1]) * reach]
  })
}

/** Draws an outline out along the z axis, centred on the origin, and closes both ends. The outline
 * runs counterclockwise as seen from +z. `bevel` cuts the edges of the ends, m. */
export function extrudeMesh(
  id: string,
  options: Readonly<{
    points: readonly Point2[]
    length: number
    bevel?: number
    /** Edges along z that are sharper than this stay sharp, rad. */
    crease?: number
  }>,
): Mesh {
  const { points, length, bevel = 0, crease = 0.6 } = options
  outline(id, points, 3)
  if (!(length > 0 && Number.isFinite(length))) throw refuse(id, 'length', 'Expected a positive number.')
  if (!(bevel >= 0 && bevel * 2 < length))
    throw refuse(id, 'bevel', 'Expected a number from 0 to half of the length.')
  const area = points.reduce((sum, p, i) => sum + turn(p, points[(i + 1) % points.length]), 0)
  if (!(area > 0)) throw refuse(id, 'points', 'Expected an outline that runs counterclockwise.')
  const made = builder()
  const inner = insetOutline(points, bevel)
  points.forEach((p, i) => {
    const next = (i + 1) % points.length
    const [before, after] = [minus(points[next], p), minus(inner[next], inner[i])]
    if (before[0] * after[0] + before[1] * after[1] < -1e-9)
      throw refuse(id, 'bevel', 'The bevel is wider than a side or a rounded corner allows.')
  })
  const edge = length / 2 - bevel
  const quad = (corners: readonly (readonly [Vec3, Vec3, Point2])[]) => {
    const [a, b, c, d] = corners.map((corner) => made.vertex(...corner))
    made.triangle(a, b, c)
    made.triangle(a, c, d)
  }
  edgesOf(points, true, crease).forEach(({ ends: [a, b], normals: [n, m], at }, i) => {
    const side = (p: Point2, z: number, normal: Point2, v: number) =>
      [
        [p[0], p[1], z],
        [normal[0], normal[1], 0],
        [z, -v],
      ] as [Vec3, Vec3, Point2]
    // Back to front along the outline: right-handed with the normal to the outside.
    quad([
      side(a, edge, n, at[0]),
      side(a, -edge, n, at[0]),
      side(b, -edge, m, at[1]),
      side(b, edge, m, at[1]),
    ])
    if (!bevel) return
    const [c, d] = [inner[i], inner[(i + 1) % inner.length]]
    for (const sign of [1, -1]) {
      const slope = (normal: Point2) => normalize([normal[0], normal[1], sign])
      const strip: [Vec3, Vec3, Point2][] = [
        [[a[0], a[1], sign * edge], slope(n), [at[0], 0]],
        [[b[0], b[1], sign * edge], slope(m), [at[1], 0]],
        [[d[0], d[1], (sign * length) / 2], slope(m), [at[1], -bevel]],
        [[c[0], c[1], (sign * length) / 2], slope(n), [at[0], -bevel]],
      ]
      quad(sign > 0 ? strip : strip.reverse())
    }
  })
  const cap = triangulate(id, inner)
  for (const sign of [1, -1]) {
    const corners = inner.map((p) =>
      made.vertex([p[0], p[1], (sign * length) / 2], [0, 0, sign], [sign * p[0], -p[1]]),
    )
    for (let i = 0; i < cap.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => corners[cap[i + k]])
      if (sign > 0) made.triangle(a, b, c)
      else made.triangle(a, c, b)
    }
  }
  return made.finish(id)
}

/** Moves a circle along a way and closes its ends, as for pipes, cables and handles. */
export function tubeMesh(
  id: string,
  options: Readonly<{ points: readonly Vec3[]; radius: number; segments?: number }>,
): Mesh {
  const { points, radius, segments = 12 } = options
  if (points.length < 2 || !points.flat().every(Number.isFinite))
    throw refuse(id, 'points', 'Expected at least 2 points with finite numbers.')
  if (!(radius > 0)) throw refuse(id, 'radius', 'Expected a positive number.')
  if (!(Number.isInteger(segments) && segments >= 3))
    throw refuse(id, 'segments', 'Expected an integer from 3.')
  const last = points.length - 1
  const steps = points.slice(1).map((p, i) => normalize(subtract(p, points[i])))
  let side = normalize(cross(Math.abs(steps[0][1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], steps[0]))
  const made = builder()
  let way = 0
  const rings = points.map((p, i) => {
    const before = steps[Math.max(i - 1, 0)]
    const after = steps[Math.min(i, last - 1)]
    const along = normalize(add(before, after), before)
    way += i ? Math.hypot(...subtract(p, points[i - 1])) : 0
    // The frame turns as little as possible, and the mitre keeps the pipe equally wide.
    const across = normalize(subtract(side, scaleVector(along, dot(side, along))))
    side = across
    const up = cross(along, across)
    const bend = normalize(subtract(after, before), across)
    const wide = 1 / Math.max(dot(along, before), 0.3) - 1
    const place = (k: number, normal?: Vec3) => {
      const angle = ((k % segments) / segments) * 2 * Math.PI
      const out = add(scaleVector(across, Math.cos(angle)), scaleVector(up, Math.sin(angle)))
      const offset = add(out, scaleVector(bend, i && i < last ? dot(out, bend) * wide : 0))
      // Each cap lies in the local section plane. A constant longitudinal V would
      // collapse every cap triangle in UV space and make its tangent undefined.
      const uv: Point2 = normal
        ? [0.5 + 0.5 * Math.cos(angle), 0.5 - 0.5 * Math.sin(angle)]
        : [k / segments, way]
      return made.vertex(add(p, scaleVector(offset, radius)), normal ?? out, uv)
    }
    return { place, along, ring: Array.from({ length: segments + 1 }, (_, k) => place(k)) }
  })
  for (let i = 0; i < last; i++)
    for (let k = 0; k < segments; k++) {
      const [a, b] = [rings[i].ring, rings[i + 1].ring]
      made.triangle(a[k], a[k + 1], b[k + 1])
      made.triangle(a[k], b[k + 1], b[k])
    }
  for (const [end, sign] of [
    [rings[0], -1],
    [rings[last], 1],
  ] as const) {
    const normal = scaleVector(end.along, sign)
    const cap = Array.from({ length: segments }, (_, k) => end.place(k, normal))
    for (let k = 1; k < segments - 1; k++)
      if (sign > 0) made.triangle(cap[0], cap[k], cap[k + 1])
      else made.triangle(cap[0], cap[k + 1], cap[k])
  }
  return made.finish(id)
}

/** Builds a sheet of `columns` by `rows` cells from a function of u and v, each from 0 to 1. Its
 * front is where u runs right and v down. Normals follow from neighbouring places, so `at` is also
 * asked one cell beyond the sheet. */
export function sheetMesh(
  id: string,
  options: Readonly<{
    columns: number
    rows: number
    at: (u: number, v: number) => Vec3
    /** Texture coordinates. Default: u and v. */
    uv?: (u: number, v: number) => Point2
  }>,
): Mesh {
  const { columns, rows, at, uv = (u, v) => [u, v] } = options
  for (const [name, value] of Object.entries({ columns, rows }))
    if (!(Number.isInteger(value) && value >= 1 && value <= 4096))
      throw refuse(id, name, 'Expected an integer from 1 to 4096.')
  const made = builder()
  // One cell more on each side, so that sheets that continue each other get equal normals.
  const wide = columns + 3
  const places = Array.from({ length: wide * (rows + 3) }, (_, i) =>
    at(((i % wide) - 1) / columns, (Math.floor(i / wide) - 1) / rows),
  )
  for (let j = 0; j <= rows; j++)
    for (let i = 0; i <= columns; i++) {
      const here = (j + 1) * wide + i + 1
      const right = subtract(places[here + 1], places[here - 1])
      const down = subtract(places[here + wide], places[here - wide])
      made.vertex(places[here], normalize(cross(down, right)), uv(i / columns, j / rows))
    }
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < columns; i++) {
      const a = j * (columns + 1) + i
      const c = a + columns + 1
      made.triangle(a, c, c + 1)
      made.triangle(a, c + 1, a + 1)
    }
  return made.finish(id)
}

/** A mesh at a place in another one. */
export type MeshPart = Readonly<{
  mesh: Mesh
  position?: Vec3
  rotation?: Quaternion
  scale?: Vec3 | number
}>
/** Joins meshes into one, so that they are drawn and culled together. Levels of detail are left
 * out: they belong to the whole and `withLevels` makes them. */
export function mergeMeshes(id: string, parts: readonly MeshPart[]): Mesh {
  if (!parts.length) throw refuse(id, 'parts', 'Expected at least one part.')
  const total = parts.reduce((sum, { mesh }) => sum + mesh.positions.length / 3, 0)
  const positions = new Float32Array(total * 3)
  const normals = new Float32Array(total * 3)
  const uvs = new Float32Array(total * 2)
  const colors = parts.some(({ mesh }) => mesh.colors) ? new Float32Array(total * 4).fill(1) : null
  const indices: number[] = []
  let base = 0
  for (const part of parts) {
    const { mesh, rotation = axisRotation([0, 1, 0], 0), scale = 1 } = part
    const position: Vec3 = part.position ?? [0, 0, 0]
    const s: Vec3 = typeof scale === 'number' ? [scale, scale, scale] : scale
    if (!s.every((value) => value !== 0 && Number.isFinite(value)))
      throw refuse(id, 'scale', 'Expected finite numbers that are not 0.')
    const count = mesh.positions.length / 3
    const read = (data: Float32Array, i: number) => data.subarray(i * 3, i * 3 + 3) as unknown as Vec3
    for (let i = 0; i < count; i++) {
      const p = read(mesh.positions, i)
      const n = read(mesh.normals, i)
      positions.set(
        add(rotate(rotation, [p[0] * s[0], p[1] * s[1], p[2] * s[2]]), position),
        (base + i) * 3,
      )
      // Normals take the inverse scale, or stretched faces would be lit from the wrong side.
      const inverse: Vec3 = [n[0] / s[0], n[1] / s[1], n[2] / s[2]]
      normals.set(rotate(rotation, normalize(inverse)), (base + i) * 3)
    }
    if (mesh.uvs) uvs.set(mesh.uvs, base * 2)
    if (mesh.colors) colors!.set(mesh.colors, base * 4)
    const mirrored = s[0] * s[1] * s[2] < 0
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const [a, b, c] = mesh.indices.subarray(i, i + 3)
      indices.push(base + a, base + (mirrored ? c : b), base + (mirrored ? b : c))
    }
    base += count
  }
  const mesh = {
    ...{ id, positions, normals, uvs, indices: new Uint32Array(indices) },
    ...(colors && { colors }),
  }
  return { ...mesh, tangents: deriveTangents(mesh) }
}
