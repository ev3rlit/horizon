import {
  add,
  cross,
  dot,
  length,
  scale,
  sub,
  unit,
  type Vec,
} from '../../../../packages/reference/src/math'
import { coating } from './aircon'
import { defineScene, type Camera, type SceneInput } from '../../../../packages/reference/src/scene'
import {
  finishes,
  library,
  materialId,
  type Finish,
  type Model,
  type Placement,
  type Station,
} from './instances'
export type { Finish, Station } from './instances'

// Survey coordinates are (east, elevation, north), in metres. Only the writer
// converts north to the renderer's -Z, including the axes of rectangular lights.
export const world = ([x, y, north]: Vec): Vec => [x, y, -north]
export const up: Vec = [0, 1, 0]
export const east: Vec = [1, 0, 0]
export const north: Vec = [0, 0, 1]
export const along = (p: Vec, axis: Vec, t: number) => add(p, scale(axis, t))
export const lerp = (a: Vec, b: Vec, t: number) => along(a, sub(b, a), t)

export class Mesh {
  private vertices: Vec[] = []
  private triangles: SceneInput['triangles'][number][] = []
  private lights: SceneInput['lights'][number][] = []
  private groups: string[] = []
  private emitters: string[] = []
  private items: Omit<Placement, 'first'>[] = []
  group = 'equipment'

  private place(
    model: Model,
    p: Vec,
    u: Vec,
    v: Vec,
    w: Vec,
    material: number,
    tag: string,
    wear?: number,
  ) {
    // stationIndex uses the reciprocal orthogonal basis for the inverse.
    // Reject shear and singular transforms here, before any rays are cast.
    const x = unit(u),
      y = unit(v),
      z = unit(w)
    if (
      !p.every(Number.isFinite) ||
      Math.max(Math.abs(dot(x, y)), Math.abs(dot(x, z)), Math.abs(dot(y, z))) > 1e-10
    )
      throw new RangeError('Expected a finite orthogonal placement for ' + tag)
    const immutable = (a: Vec) => Object.freeze(world(a))
    this.items.push({
      model,
      p: immutable(p),
      u: immutable(u),
      v: immutable(v),
      w: immutable(w),
      material,
      tag,
      ...(wear !== undefined && { wear }),
    })
  }

  block(p: Vec, u: Vec, v: Vec, w: Vec, material: Finish, tag = this.group) {
    this.place('Block', p, u, v, w, materialId(material), tag)
  }

  private face(a: number, b: number, c: number, material: Finish, tag: string) {
    this.triangles.push({ indices: [a, b, c], material: materialId(material) })
    this.groups.push(tag)
  }

  // The Blender library is authored in metres, Z up with -Y pointing out
  // from the mounting face. Keep indexed vertices and bake only placement.
  part(
    name: Exclude<Model, 'Block' | 'Cylinder'>,
    p: Vec,
    outward: Vec,
    size: Vec = [1, 1, 1],
    tag = this.group,
    wear?: number,
  ) {
    const n = unit(outward),
      u = unit(cross(n, up)),
      v = cross(u, n)
    this.place(name, p, scale(u, size[0]), scale(n, -size[1]), scale(v, size[2]), -1, tag, wear)
  }

  quad(a: Vec, b: Vec, c: Vec, d: Vec, material: Finish, tag = this.group) {
    const n = this.vertices.length
    this.vertices.push(world(a), world(b), world(c), world(d))
    this.face(n, n + 1, n + 2, material, tag)
    this.face(n, n + 2, n + 3, material, tag)
  }

  // Closed extrusion, with shared end vertices. The perimeter is convex.
  prism(base: Vec[], axis: Vec, material: Finish, tag = this.group) {
    const offset = this.vertices.length
    const n = base.length
    for (const p of base) this.vertices.push(world(p))
    for (const p of base) this.vertices.push(world(add(p, axis)))
    for (let i = 0; i < n; i++) {
      const a = offset + i
      const b = offset + ((i + 1) % n)
      this.face(a, b, b + n, material, tag)
      this.face(a, b + n, a + n, material, tag)
      if (i > 0 && i + 1 < n) {
        this.face(offset, b, a, material, tag)
        this.face(offset + n, a + n, b + n, material, tag)
      }
    }
  }

  box(centre: Vec, size: Vec, material: Finish, tag = this.group) {
    const p = sub(centre, scale(size, 0.5))
    const [w, h, d] = size
    this.block(p, [w, 0, 0], [0, h, 0], [0, 0, d], material, tag)
  }

  beam(a: Vec, b: Vec, width: number, material: Finish, tag = this.group) {
    const axis = sub(b, a)
    const dir = unit(axis)
    const u = scale(unit(cross(dir, Math.abs(dir[1]) > 0.99 ? north : up)), width / 2)
    const v = cross(dir, u)
    this.block(sub(sub(a, u), v), scale(u, 2), scale(v, 2), axis, material, tag)
  }

  disc(p: Vec, normal: Vec, radius: number, depth: number, material: Finish, tag = this.group) {
    const n = unit(normal)
    const u = unit(cross(n, Math.abs(n[1]) > 0.99 ? north : up))
    const v = cross(n, u)
    this.place(
      'Cylinder',
      p,
      scale(u, radius),
      scale(v, radius),
      scale(n, depth),
      materialId(material),
      tag,
    )
  }

  lamp(p: Vec, u: Vec, v: Vec, radiance: Vec, tag = this.group) {
    this.lights.push({ corner: world(along(p, add(u, v), -0.5)), u: world(u), v: world(v), radiance })
    this.emitters.push(tag, tag)
  }

  finish(camera: Camera): Station {
    const scene = defineScene({
      camera,
      environment: [0.145, 0.46, 0.78],
      vertices: this.vertices,
      materials: Object.values(finishes),
      triangles: this.triangles,
      lights: this.lights,
    })
    const models = library(camera)
    let triangles = scene.faces.length
    const placements = this.items.map((item) => {
      const first = triangles
      triangles += models[item.model].faces.length
      return Object.freeze({ ...item, first })
    })
    return Object.freeze({
      scene,
      library: models,
      ...(placements.some((p) => p.model === 'Exchanger') && { coating: coating() }),
      placements: Object.freeze(placements),
      triangles,
      baseTags: Object.freeze(this.groups.concat(this.emitters)),
    })
  }
}

// A local wall frame keeps seams, lights and windows on the same plane,
// including the bevel at the corner of the accommodation block.
export function wall(m: Mesh, start: Vec, end: Vec) {
  const span = length(sub(end, start))
  const u = unit(sub(end, start))
  const n = cross(up, u)
  const point = (s: number, h: number, out = 0) => along(along(along(start, u, s), up, h), n, out)
  function panel(
    s: number,
    h: number,
    w: number,
    height: number,
    mat: Finish,
    out = 0.04,
    tag?: string,
  ) {
    // Recess the backs of nested trim by their thickness. Flush backs
    // otherwise occupy the same plane when seen from inside the module.
    const back = -out * 0.18
    m.block(
      point(s - w / 2, h - height / 2, back),
      scale(u, w),
      scale(up, height),
      scale(n, out - back),
      mat,
      tag,
    )
  }
  function window(s: number, h: number, w: number, height: number, tag?: string) {
    panel(s, h, w + 0.2, height + 0.2, 'patch', 0.09)
    panel(s, h, w + 0.1, height + 0.1, 'iron', 0.12)
    panel(s, h, w, height, 'glass', 0.13, tag)
    panel(s, h + height * 0.5 + 0.06, w + 0.22, 0.045, 'frost', 0.17)
    panel(s, h - height * 0.5 - 0.06, w + 0.18, 0.045, 'steel', 0.19)
  }
  function lamp(
    s: number,
    h: number,
    w: number,
    height: number,
    radiance: Vec,
    tag?: string,
    out = 0.24,
  ) {
    panel(s, h, w + 0.1, height + 0.12, 'iron', out - 0.017)
    m.lamp(point(s, h, out), scale(u, w), scale(up, height), radiance, tag)
  }
  // The source pivot sits at bracket level, 205 mm from the wall. Anchor
  // both feet just inside the mounting plane to avoid coplanar backs.
  function exchanger(s: number, h: number, size: number, wear: number, out = 0) {
    if (!Number.isInteger(wear) || wear < 0 || wear > 255) throw new RangeError('Invalid coating weight')
    const origin = point(s, h - size * 0.36, out + size * 0.204)
    m.part('Exchanger', origin, n, [size, size, size], m.group, wear)
  }
  return { point, panel, window, lamp, span, u, n, exchanger }
}
