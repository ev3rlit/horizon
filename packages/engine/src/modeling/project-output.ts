import {
  extrudeMesh,
  latheMesh,
  mergeMeshes,
  roundOutline,
  sheetMesh,
  tubeMesh,
  type MeshPart,
  type Point2,
} from '../geometry/tessellation/shapes.js'
import { boxMesh } from '../geometry/tessellation/meshes.js'
import type { Mesh, Vec3 } from '../geometry/tessellation/types.js'
import type { ArtifactMesh } from './artifact.js'
import type { SourcePath } from '../result.js'
import { rotationXYZ } from './compile.js'
import { fail } from './source.js'
import type { ElementKey } from './solid.js'

type Reservation = { outputs?: number; samples?: number; workingBytes?: number }
type Range = [firstTriangle: number, count: number, key: (string | number)[]]
type Layers = Map<string, ArtifactMesh>
const origin: Vec3 = [0, 0, 0]
const mm = (v: Vec3): Vec3 => {
  if (!Array.isArray(v) || v.length !== 3 || !v.every(Number.isFinite)) fail('transform', ['point'])
  return [v[0] / 1000, v[1] / 1000, v[2] / 1000]
}
const meters = ([x, y]: Point2): Point2 => [x / 1000, y / 1000]
const axis = (n: number) => {
  if (!Number.isInteger(n) || n < 1 || n > 4096)
    fail('project.limit', ['segments'], { value: String(n), limit: 4096 })
}
const metadata = new WeakMap<ArtifactMesh, readonly Range[]>()
type Origin = { file: string; path: SourcePath }
const origins = new WeakMap<Range, Origin>()
const rangeAt = (mesh: ArtifactMesh, triangle: number) =>
  metadata.get(mesh)?.find(([first, count]) => first <= triangle && triangle < first + count)

/** Resolve the source expression for an emitted triangle without persisting it in renderer data. */
export function projectOrigin(mesh: ArtifactMesh, triangle: number) {
  const segment = rangeAt(mesh, triangle)
  return segment && origins.get(segment)
}

/** Map a visible triangle to its original repeat key and local face number. */
export function projectElement(mesh: ArtifactMesh, triangle: number) {
  const r = rangeAt(mesh, triangle)
  return r && { key: r[2].slice(), triangle: triangle - r[0] }
}

// One batch per prototype. The caller owns the budget across all batches in a candidate.
// Compiled placement inputs use millimetres here. The shared tessellators use metres.
export class ProjectOutput {
  key: (number | string)[] = []
  origin?: Origin
  readonly ranges = new Map<string, Range[]>()
  private readonly layers = new Map<string, MeshPart[]>()
  private readonly blanks = new Map<string, Mesh>()
  private readonly charged = new WeakSet<Mesh>()
  constructor(
    readonly preview: boolean,
    private readonly reserve: (counts: Reservation) => void,
  ) {}

  private allocate(vertices: number, triangles: number, samples = 0) {
    if (vertices < 0 || triangles < 0) fail('project.type', ['count'])
    // xyz, normals, UV, tangent; three indices per triangle.
    this.reserve({ outputs: 1, samples, workingBytes: vertices * 48 + triangles * 12 })
  }
  private put(role: string, mesh: Mesh, at: Vec3, turn?: Vec3, metric = false) {
    if (!role.length || (turn && (turn.length !== 3 || !turn.every(Number.isFinite))))
      fail('transform', ['turn'])
    const parts = this.layers.get(role) ?? []
    const ranges = this.ranges.get(role) ?? []
    const last = ranges.at(-1)
    ranges.push([last ? last[0] + last[1] : 0, mesh.indices.length / 3, this.key.slice()])
    if (this.origin) origins.set(ranges.at(-1)!, this.origin)
    parts.push({ mesh, position: metric ? at : mm(at), rotation: turn && rotationXYZ(turn) })
    this.layers.set(role, parts)
    this.ranges.set(role, ranges)
  }

  /** Reserve before calling an exact-quality metre-space tessellator. */
  metric(
    role: string,
    at: Vec3,
    turn: Vec3 | undefined,
    counts: { vertices: number; triangles: number; samples?: number },
    build: () => Mesh,
  ) {
    this.allocate(counts.vertices, counts.triangles, counts.samples)
    const mesh = build()
    if (
      !mesh.positions.every(Number.isFinite) ||
      !mesh.normals.every(Number.isFinite) ||
      mesh.tangents?.some((n) => !Number.isFinite(n)) ||
      mesh.uvs?.some((n) => !Number.isFinite(n))
    )
      fail('project.type', ['mesh'])
    this.put(role, mesh, at, turn, true)
  }

  add(role: string, mesh: Mesh, at: Vec3 = origin, turn?: Vec3) {
    const bytes = [
      mesh.positions,
      mesh.normals,
      mesh.uvs,
      mesh.colors,
      mesh.tangents,
      mesh.indices,
    ].reduce((n, b) => n + (b?.byteLength ?? 0), 0)
    this.reserve({ outputs: 1, workingBytes: this.charged.has(mesh) ? 0 : bytes })
    this.charged.add(mesh)
    this.put(role, mesh, at, turn)
  }

  panel(
    role: string,
    at: Vec3,
    outline: readonly Point2[],
    depth: number,
    radius = 0,
    bevel = 0,
    turn?: Vec3,
  ) {
    axis(outline.length)
    const steps = this.preview ? 2 : 4
    const cuts = outline.length * (radius ? steps + 1 : 1)
    const edge = this.preview ? 0 : bevel
    this.allocate((edge ? 14 : 6) * cuts, (edge ? 8 : 4) * cuts - 4)
    const profile = radius ? roundOutline(outline, radius, steps) : outline
    this.put(
      role,
      extrudeMesh('panel', {
        points: profile.map(meters),
        length: depth / 1000,
        bevel: edge / 1000,
        crease: 0.65,
      }),
      at,
      turn,
    )
  }
  pad(role: string, at: Vec3, size: Vec3, radius = 0, bevel = 0, turn?: Vec3) {
    if (size.some((n) => !(n > 0))) fail('project.type', ['size'])
    if ((!radius && !bevel) || (this.preview && radius <= 22)) {
      const key = size.join(',')
      let mesh = this.blanks.get(key)
      if (!mesh) {
        this.allocate(24, 12)
        mesh = boxMesh('block', mm(size))
        this.blanks.set(key, mesh)
      } else this.reserve({ outputs: 1 })
      this.put(role, mesh, at, turn)
    } else {
      const [w, h, l] = size
      this.panel(
        role,
        at,
        [
          [-w / 2, -h / 2],
          [w / 2, -h / 2],
          [w / 2, h / 2],
          [-w / 2, h / 2],
        ],
        l,
        radius,
        bevel,
        turn,
      )
    }
  }
  pads(role: string, placements: readonly { at: Vec3; size: Vec3; turn: Vec3 }[]) {
    const prefix = this.key
    try {
      placements.forEach(({ at, size, turn }, i) => {
        this.key = [...prefix, i]
        this.pad(role, at, size, 0, 0, turn)
      })
    } finally {
      this.key = prefix
    }
  }

  sheet(role: string, columns: number, rows: number, at: (u: number, v: number) => Vec3, flip = false) {
    axis(columns)
    axis(rows)
    const decimate = (n: number, min: number) =>
      this.preview && n > min ? Math.max(min, Math.round(n * 0.4)) : n
    this.sheetRaw(role, decimate(columns, 8), decimate(rows, 6), at, flip)
  }
  // Folded boundaries supply their own preview sampling grid.
  sheetRaw(
    role: string,
    columns: number,
    rows: number,
    at: (u: number, v: number) => Vec3,
    flip = false,
  ) {
    axis(columns)
    axis(rows)
    this.allocate((columns + 1) * (rows + 1), 2 * columns * rows, (columns + 3) * (rows + 3))
    this.put(
      role,
      sheetMesh('skin', { columns, rows, at: (u, v) => mm(at(flip ? 1 - u : u, v)) }),
      origin,
    )
  }
  tube(role: string, path: readonly Vec3[], r: number, n = 8) {
    axis(n)
    const segments = this.preview ? Math.min(n, 5) : n
    this.allocate(path.length * (segments + 1) + 2 * segments, 2 * path.length * segments - 4)
    this.put(role, tubeMesh('seal', { points: path.map(mm), radius: r / 1000, segments }), origin)
  }
  spin(
    role: string,
    at: Vec3,
    profile: readonly Point2[],
    n = 64,
    turn: Vec3 = [0, 0, -Math.PI / 2],
    closed = true,
  ) {
    axis(n)
    const segments = this.preview && n >= 24 ? Math.ceil(n / 8) * 4 : n
    const edges = profile.length - (closed ? 0 : 1)
    this.allocate(2 * (segments + 1) * edges, 2 * segments * edges)
    this.put(
      role,
      latheMesh('turn', { points: profile.map(meters), segments, crease: 0.8, closed }),
      at,
      turn,
    )
  }

  bake(id: string, previous?: Layers, meshByRole?: Record<string, string>): Layers {
    const output: Layers = new Map()
    for (const [role, parts] of this.layers) {
      const name = meshByRole?.[role] ?? id + '_' + role
      const first = parts[0]
      const direct = parts.length === 1 && !first.rotation && first.position!.every((n) => !n)
      if (!direct) {
        const stride = parts.some((p) => p.mesh.colors) ? 64 : 48
        this.reserve({
          workingBytes: parts.reduce(
            (n, { mesh }) => n + (stride * mesh.positions.length) / 3 + mesh.indices.byteLength,
            0,
          ),
        })
      }
      const mesh = direct ? { ...first.mesh, id: name } : mergeMeshes(name, parts)
      const last = previous?.get(role)
      const ranges = this.ranges.get(role)!
      // Preserve tables only for the same semantic outputs with unchanged connectivity.
      const same =
        last?.id === name &&
        last.indices.length === mesh.indices.length &&
        JSON.stringify(metadata.get(last)) === JSON.stringify(ranges) &&
        mesh.indices.every((n, i) => n === last.indices[i])
      const keys = (kind: 'vertices' | 'faces', count: number) =>
        same && last[kind].length === count
          ? last[kind]
          : Array.from({ length: count }, (_, i): ElementKey => [name, kind, String(i)])
      const result = {
        ...mesh,
        vertices: keys('vertices', mesh.positions.length / 3),
        faces: keys('faces', mesh.indices.length / 3),
      }
      metadata.set(result, ranges)
      output.set(role, result)
    }
    return output
  }
}
