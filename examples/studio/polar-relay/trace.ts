// One full-detail local BVH per assembly. Do not base the CPU shadow or
// secondary rays on the frustum or detail cut of the interactive camera.
import type { Intersector } from '../../../packages/reference/src/intersect'
import { at, cross, dot, scale, sub, unit, type Vec } from '../../../packages/reference/src/math'
import type { Scene, Triangle } from '../../../packages/reference/src/scene'
import { stationIndex, type IndexedModel } from './reference/index'
import type { Placement, Station } from './reference/instances'
import { readCut, vertex, type Archive } from './archive'
import type { cornices } from './cover'
import { retained, type Layout } from './layout'
import { relief } from './relief'
import { coating, paint } from './scene'
import { surface, type Maps } from './surface'

export type Winter = Maps & {
  station: Station
  lit: Scene
  archive: Archive
  source: Uint8Array
  plan: Layout
  caps: ReturnType<typeof cornices>
  snow: Uint8Array
}
const kit = 128
type Attributes = { uv: Float32Array; indices: Uint16Array }

function triangle(a: Vec, b: Vec, c: Vec, id: number, material: number): Triangle | null {
  const normal = cross(sub(b, a), sub(c, a))
  if (dot(normal, normal) === 0) return null
  return { a, b, c, id, material, light: -1, normal: unit(normal) }
}
// UV charts follow the original vertices even across reflected instances.
// Use signed sub-areas on the world triangle, stable on thin strips.
function uv({ a, b, c, normal }: Triangle, p: Vec, { uv, indices }: Attributes, face: number) {
  const u = sub(b, a),
    v = sub(c, a),
    q = sub(p, a)
  const area = dot(normal, cross(u, v))
  const b1 = dot(normal, cross(q, v)) / area,
    b2 = dot(normal, cross(u, q)) / area
  const i = indices[3 * face] * 2,
    j = indices[3 * face + 1] * 2,
    k = indices[3 * face + 2] * 2
  const channel = (s: number) => uv[i + s] * (1 - b1 - b2) + uv[j + s] * b1 + uv[k + s] * b2
  return [channel(0), channel(1)]
}

export function winterIndex(data: Winter) {
  const { station, lit, source, plan, archive, caps, snow } = data
  const { Block, Cylinder, Shelter, Receiver } = station.library
  const lib: Record<string, IndexedModel> & { Block: IndexedModel } = {
    Block,
    Cylinder,
    Shelter,
    Receiver,
  }
  const maps = new Map<string, Attributes>()
  const view = new DataView(source.buffer, source.byteOffset, archive.vertexBytes)
  let collapsed = 0
  for (const [name, part] of Object.entries(archive.parts)) {
    const coords = new Float32Array(2 * part.count)
    const slot = new Uint8Array(part.count)
    const vertices = Array.from({ length: part.count }, (_, i): Vec => {
      const v = vertex(view, part, i)
      coords.set(v.uv, i * 2)
      slot[i] = v.material
      return [v.position[0] / part.size[0], v.position[1] / part.size[1], v.position[2] / part.size[2]]
    })
    const indices = readCut(source.subarray(archive.vertexBytes), part, 0)
    const faces: Triangle[] = []
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i],
        b = indices[i + 1],
        c = indices[i + 2]
      const f = triangle(vertices[a], vertices[b], vertices[c], faces.length, kit + slot[a])
      if (!f) {
        collapsed++
        continue
      }
      // Removing a triangle that collapsed at 16 bit precision must not
      // shift the UV lookup for a later intact face.
      const k = faces.length * 3
      if (k !== i) {
        indices[k] = a
        indices[k + 1] = b
        indices[k + 2] = c
      }
      faces.push(f)
    }
    lib[name] = { faces, data: { vertices } }
    maps.set(name, { indices, uv: coords })
  }
  const faces: Triangle[] = []
  for (const [a, b, c] of caps.triangles) {
    const f = triangle(caps.vertices[a], caps.vertices[b], caps.vertices[c], faces.length, 14)
    if (!f) throw Error('Degenerate snow ridge')
    faces.push(f)
  }
  lib.Cornice = { faces, data: { vertices: caps.vertices } }
  const placements: Placement<string>[] = []
  let end = lit.faces.length
  function place(p: Omit<Placement<string>, 'first'>) {
    placements.push({ ...p, first: end })
    end += lib[p.model].faces.length
  }
  for (const p of retained(station, plan)) {
    const slot = coating(p)
    place({ ...p, material: slot < 0 ? -1 : slot - paint })
  }
  for (const { name, ...p } of plan.fixtures) place({ ...p, model: name, material: -1 })
  place({
    p: [0, 0, 0],
    u: [1, 0, 0],
    v: [0, 1, 0],
    w: [0, 0, 1],
    tag: 'ridge',
    material: -1,
    model: 'Cornice',
  })
  if (placements.length >= 65536) throw Error('Too many instances')
  const owner = new Uint16Array(end)
  for (const [i, p] of placements.entries()) owner.fill(i, p.first, p.first + lib[p.model].faces.length)
  const mesh = stationIndex({ scene: lit, library: lib, placements })
  const ground = relief(snow, end)
  const palette = surface(data, lit.data.materials)
  const index: Intersector = {
    closest(ray, max = Infinity, min = 0) {
      const hit = mesh.closest(ray, max, min)
      const step = ground(ray, hit?.t ?? max, min)
      if (step)
        return { face: step.face, t: step.t, albedo: palette.drift(at(ray, step.t), step.pressure) }
      if (!hit || hit.face.light >= 0) return hit
      const { face, t } = hit
      const p = at(ray, t)
      const n = dot(ray.direction, face.normal) > 0 ? scale(face.normal, -1) : face.normal
      let rgb: Vec
      if (face.material >= kit) {
        const item = placements[owner[face.id]]
        const [u, v] = uv(face, p, maps.get(item.model)!, face.id - item.first)
        rgb = palette.equipment(face.material - kit, u, v, item.wear ?? 0)
      } else rgb = palette.metal(face.material, p, n)
      return { face, t, albedo: palette.coat(rgb, p, n) }
    },
    occluded(ray, max, min = 0) {
      return mesh.occluded(ray, max, min) || ground(ray, max, min) !== null
    },
  }
  const stats = {
    models: Object.keys(lib).length,
    placements: placements.length,
    collapsed,
    stored: lit.faces.length + Object.values(lib).reduce((n, m) => n + m.faces.length, 0),
    expanded: end,
    depthBytes: snow.byteLength,
  }
  return { index, stats }
}
