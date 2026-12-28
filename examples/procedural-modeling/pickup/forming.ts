import {
  boxMesh,
  extrudeMesh,
  latheMesh,
  mergeMeshes,
  roundOutline,
  sheetMesh,
  tubeMesh,
  type Mesh,
  type MeshPart,
  type Point2,
  type Vec3,
} from '../../../packages/rendering/src/host'
import type { ArtifactMesh, ElementKey } from '../../../packages/engine/src/modeling'
import { Euler, Quaternion } from 'three'

export type V = Vec3
export type Pair = Point2
export type Finish =
  | 'body'
  | 'glass'
  | 'lens'
  | 'ink'
  | 'liner'
  | 'dark'
  | 'rubber'
  | 'tread'
  | 'steel'
  | 'grille'
  | 'alloy'
  | 'red'
  | 'amber'
  | 'chrome'
  | 'flute'
  | 'rotor'
  | 'caliper'
  | 'bulb'
  | 'leather'
  | 'saddle'
  | 'carpet'
  | 'instrument'
  | 'ivory'
export const pi = Math.PI
export const origin: V = [0, 0, 0]
export const mm = ([x, y, z]: V): V => [x / 1000, y / 1000, z / 1000]
export const mix = (x: number, y: number, t: number) => x + (y - x) * t
export const clamp = (t: number) => Math.min(1, Math.max(t, 0))
export const ease = (t: number) => clamp(t) ** 2 * (3 - 2 * clamp(t))
export const blend = (a: V, b: V, t: number): V => [
  mix(a[0], b[0], t),
  mix(a[1], b[1], t),
  mix(a[2], b[2], t),
]
export const points = (n: number, at: (u: number) => V) =>
  Array.from({ length: n + 1 }, (_, i) => at(i / n))
export const rect = (w: number, h: number): Pair[] => [
  [-w / 2, -h / 2],
  [w / 2, -h / 2],
  [w / 2, h / 2],
  [-w / 2, h / 2],
]
const radians = (v: V) => new Quaternion().setFromEuler(new Euler(...v)).toArray()
const meters = ([x, y]: Pair): Pair => [x / 1000, y / 1000]

// One selectable pressing may contain many repeated cuts and trims. Merge only within
// that pressing and finish, before placing the same immutable mesh on the other side.
export class Press {
  constructor(readonly preview = false) {}
  private readonly layers = new Map<Finish, MeshPart[]>()
  add(role: Finish, mesh: Mesh, at: V = origin, turn?: V) {
    if (!this.layers.has(role)) this.layers.set(role, [])
    this.layers.get(role)!.push({ mesh, position: mm(at), rotation: turn && radians(turn) })
  }
  panel(role: Finish, at: V, outline: readonly Pair[], depth: number, radius = 0, bevel = 0, turn?: V) {
    const profile = radius ? roundOutline(outline, radius, this.preview ? 2 : 4) : outline
    this.add(
      role,
      extrudeMesh('panel', {
        points: profile.map(meters),
        length: depth / 1000,
        bevel: this.preview ? 0 : bevel / 1000,
        crease: 0.65,
      }),
      at,
      turn,
    )
  }
  pad(role: Finish, at: V, [w, h, l]: V, radius = 0, bevel = 0, turn?: V) {
    if ((!radius && !bevel) || (this.preview && radius <= 22))
      this.add(role, boxMesh('block', mm([w, h, l])), at, turn)
    else this.panel(role, at, rect(w, h), l, radius, bevel, turn)
  }
  /** Reuse identical unrounded blanks within this batch. Emit in declaration
   * order so a repeated size never changes a selectable face address. */
  pads(role: Finish, placements: readonly { at: V; size: V; turn: V }[]) {
    const blanks = new Map<string, Mesh>()
    for (const { at, size, turn } of placements) {
      const key = size.join(',')
      let mesh = blanks.get(key)
      if (!mesh) {
        mesh = boxMesh('block', mm(size))
        blanks.set(key, mesh)
      }
      this.add(role, mesh, at, turn)
    }
  }
  sheet(role: Finish, columns: number, rows: number, at: (u: number, v: number) => V, flip = false) {
    if (this.preview) {
      if (columns > 8) columns = Math.max(8, Math.round(columns * 0.4))
      if (rows > 6) rows = Math.max(6, Math.round(rows * 0.4))
    }
    this.add(role, sheetMesh('skin', { columns, rows, at: (u, v) => mm(at(flip ? 1 - u : u, v)) }))
  }
  tube(role: Finish, path: V[], r: number, n = 8) {
    this.add(
      role,
      tubeMesh('seal', {
        points: path.map(mm),
        radius: r / 1000,
        segments: this.preview ? Math.min(n, 5) : n,
      }),
    )
  }
  spin(
    role: Finish,
    at: V,
    profile: readonly Pair[],
    segments = 64,
    turn: V = [0, 0, -pi / 2],
    closed = true,
  ) {
    this.add(
      role,
      latheMesh('turn', {
        points: profile.map(meters),
        segments: this.preview && segments >= 24 ? Math.ceil(segments / 8) * 4 : segments,
        crease: 0.8,
        closed,
      }),
      at,
      turn,
    )
  }
  bake(id: string, previous?: Layers): Layers {
    const output: Layers = new Map()
    for (const [role, parts] of this.layers) {
      const name = id + '_' + role
      const mesh =
        parts.length === 1 && !parts[0].rotation && parts[0].position!.every((n) => !n)
          ? { ...parts[0].mesh, id: name }
          : mergeMeshes(name, parts)
      const last = previous?.get(role)
      const index = (kind: 'vertices' | 'faces', count: number) =>
        last?.[kind].length === count
          ? last[kind]
          : Array.from({ length: count }, (_, i): ElementKey => [name, kind, String(i)])
      output.set(role, {
        ...mesh,
        vertices: index('vertices', mesh.positions.length / 3),
        faces: index('faces', mesh.indices.length / 3),
      })
    }
    return output
  }
}
export type Layers = Map<Finish, ArtifactMesh>
