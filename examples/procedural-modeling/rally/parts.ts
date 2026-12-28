import { wheelCentre } from './dimensions'
import type { Pressings } from './pressings'
import {
  Matrix4,
  Vector3,
  Quaternion,
  Euler,
  type BufferGeometry,
  SphereGeometry,
  TorusGeometry,
  CatmullRomCurve3,
} from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import type {
  Affine,
  ArtifactMesh,
  ModelArtifact,
  ElementKey,
} from '../../../packages/engine/src/modeling'
import {
  compileSkeleton,
  skeleton,
  joint,
  slide,
  drive,
  turn,
} from '../../../packages/engine/src/animation'
import { space } from '../../../packages/engine/src/field'
import { quantity } from '../../../packages/engine/src/units'
import {
  sheetMesh,
  tubeMesh,
  latheMesh,
  type Mesh,
  type Vec3,
} from '../../../packages/rendering/src/host'

export type V = Vec3
export const pi = Math.PI,
  X: V = [0, pi / 2, 0],
  Y: V = [-pi / 2, 0, 0],
  Z: V = [0, 0, 0]
export const base = {
  flare: 0,
  red: false,
  lit: false,
  door: 0,
  rightDoor: 0,
  steer: 0,
  roll: 0,
  travel: 0,
  wideRim: false,
  mirror: 0,
  revision: 0,
}
export type State = typeof base
export const edited = {
  ...base,
  flare: 12,
  red: true,
  lit: true,
  door: 65,
  steer: 0.48,
  roll: pi / 2,
  wideRim: true,
  mirror: 5,
  revision: 1,
}
export function checked(s: State) {
  for (const [k, v] of Object.entries(base)) {
    const a = s[k as keyof State]
    if (typeof a !== typeof v || (typeof a === 'number' && !Number.isFinite(a)))
      throw Error('Invalid ' + k)
  }
  if (
    s.flare < 0 ||
    s.flare > 12 ||
    Math.abs(s.travel) > 30 ||
    Math.abs(s.steer) > 0.55 ||
    Math.abs(s.mirror) > 15 ||
    [s.door, s.rightDoor].some((a) => a < 0 || a > 65) ||
    !Number.isSafeInteger(s.revision) ||
    s.revision < 0
  )
    throw Error('Outside assembly limits')
  return s
}
export function mm([x, y, z]: V): V {
  return [x * 0.001, y * 0.001, z * 0.001]
}
export function mix(a: number, b: number, u: number) {
  return a + (b - a) * u
}
export function path(points: V[], steps: number) {
  return new CatmullRomCurve3(points.map((p) => new Vector3(...p)))
    .getPoints(steps)
    .map((v) => v.toArray())
}
export function shape(g: BufferGeometry): Mesh {
  const a = g.attributes
  return {
    id: 'local',
    positions: Float32Array.from(a.position.array, (v) => v * 0.001),
    normals: Float32Array.from(a.normal.array),
    uvs: Float32Array.from(a.uv.array),
    indices: g.index
      ? Uint32Array.from(g.index.array)
      : Uint32Array.from({ length: a.position.count }, (_, i) => i),
  }
}
export function transform(at: V = Z, r: V = Z, scale: V = [1, 1, 1]) {
  return new Matrix4().compose(
    new Vector3(...mm(at)),
    new Quaternion().setFromEuler(new Euler(...r)),
    new Vector3(...scale),
  )
}
export function affine(m: Matrix4): Affine {
  const e = m.elements
  return [e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10], e[12], e[13], e[14]]
}
export function matrix(m: Affine) {
  return new Matrix4().fromArray([
    ...m.slice(0, 3),
    0,
    ...m.slice(3, 6),
    0,
    ...m.slice(6, 9),
    0,
    ...m.slice(9),
    1,
  ])
}
const wheelRig = compileSkeleton(
  skeleton(
    space('Axle', 'm'),
    joint('Strut', null, slide('y', drive('travel', 'm'))),
    joint('Knuckle', 'Strut', turn('y', drive('steer', 'rad'))),
    joint('Hub', 'Knuckle', turn('x', drive('roll', 'rad'))),
  ),
)
export const axle = (side: number, end: number) =>
  (side < 0 ? 'Left' : 'Right') + (end < 0 ? 'Rear' : 'Front')
export function joints(s: State) {
  checked(s)
  const out = new Map<string, Matrix4>([['body', new Matrix4()]])
  for (const side of [-1, 1]) {
    const hinge = transform([side * 825, 595, 718])
    const d = hinge
      .clone()
      .multiply(transform(Z, [0, (-side * (side < 0 ? s.door : s.rightDoor) * pi) / 180, 0]))
      .multiply(hinge.invert())
    out.set('door' + side, d)
    out.set('mirror' + side, d.clone().multiply(transform([side > 0 ? s.mirror : 0, 0, 0])))
    for (const end of [-1, 1]) {
      const pose = wheelRig.read({
        travel: quantity('m', s.travel / 1000),
        steer: quantity('rad', end > 0 ? s.steer : 0),
        roll: quantity('rad', s.roll),
      })
      if (!pose.ok) throw Error(pose.error.code)
      for (const key of ['Hub', 'Knuckle'] as const) {
        const j = pose.value.joints[key]
        const [track, radius, axleOffset] = wheelCentre
        const placement = transform([track * side, radius, axleOffset * end]).multiply(
          new Matrix4().compose(
            new Vector3(...j.position),
            new Quaternion(...j.rotation),
            new Vector3(1, 1, 1),
          ),
        )
        out.set(axle(side, end) + key, placement)
      }
    }
  }
  return out
}
type Piece = { id: string; mesh: ArtifactMesh; role: string; parent: string; local: Matrix4 }
export class Car {
  readonly parts: Piece[] = []
  private shapes = new Map<string, ArtifactMesh>()
  private names = new Set<string>()
  constructor(
    readonly state: State,
    readonly kit?: Pressings,
  ) {
    checked(state)
  }
  artifact(s: State = this.state): ModelArtifact {
    if (s.flare !== this.state.flare || s.wideRim !== this.state.wideRim)
      throw Error('Geometry revision mismatch')
    const frames = joints(s)
    const instances = this.parts.map(({ id, mesh, role, parent, local }) => ({
      id,
      part: id,
      mesh,
      material: role,
      tint: [1, 1, 1, 1] as const,
      matrix: affine(frames.get(parent)!.clone().multiply(local)),
    }))
    return {
      instances,
      meshes: [...new Set(instances.map((i) => i.mesh))],
      revision: s.revision,
      losses: [],
    }
  }
  // Cache profiles in this document only. Instance ids and roles never encode mesh identity.
  group(prefix: string, parent = 'body', frame = new Matrix4()) {
    const add = (
      name: string,
      role: string,
      build: () => Mesh,
      at: V = Z,
      r: V = Z,
      key = prefix + name,
      scale: V = [1, 1, 1],
    ) => {
      const id = prefix + name
      if (this.names.has(id)) throw Error('Duplicate ' + id)
      this.names.add(id)
      let mesh = this.shapes.get(key)
      if (!mesh) {
        const raw = build()
        const keys = (kind: string, n: number) =>
          Array.from({ length: n }, (_, i): ElementKey => [id, kind, String(i)])
        mesh = {
          vertices: keys('vertex', raw.positions.length / 3),
          faces: keys('triangle', raw.indices.length / 3),
          ...raw,
          id: 'shape_' + id,
        }
        this.shapes.set(key, mesh)
      }
      this.parts.push({ id, role, parent, mesh, local: frame.clone().multiply(transform(at, r, scale)) })
    }
    const box = (id: string, role: string, at: V, size: V, radius = 1, r: V = Z) =>
      add(
        id,
        role,
        () => shape(new RoundedBoxGeometry(...size, 2, radius)),
        at,
        r,
        'box' + JSON.stringify([size, radius]),
      )
    const ball = (id: string, role: string, at: V, radii: V, r: V = Z) =>
      add(id, role, () => shape(new SphereGeometry(1, 32, 20)), at, r, 'sphere', radii)
    const ring = (id: string, role: string, at: V, radius: number, wire: number, r: V = Z, n = 64) =>
      add(
        id,
        role,
        () => shape(new TorusGeometry(radius, wire, 10, n)),
        at,
        r,
        'ring' + [radius, wire, n],
      )
    const tube = (id: string, role: string, points: V[], radius: number, n = 10) =>
      add(id, role, () => tubeMesh(id, { points: points.map(mm), radius: radius / 1000, segments: n }))
    const surface = (
      id: string,
      role: string,
      fn: (u: number, v: number) => V,
      columns = 32,
      rows = 16,
      flip = false,
    ) => add(id, role, () => sheetMesh(id, { columns, rows, at: (u, v) => mm(fn(flip ? 1 - u : u, v)) }))
    const lathe = (
      id: string,
      role: string,
      at: V,
      profile: number[][],
      r: V = [pi / 2, 0, 0],
      n = 64,
      closed = false,
    ) =>
      add(
        id,
        role,
        () =>
          latheMesh(id, {
            points: profile.map(([x, y]) => [x / 1000, y / 1000]),
            segments: n,
            closed,
            crease: 0.9,
          }),
        at,
        r,
        'lathe' + JSON.stringify([profile, n, closed]),
      )
    return { add, box, ball, ring, tube, surface, lathe }
  }
}
