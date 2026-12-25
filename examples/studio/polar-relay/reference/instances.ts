// One copy of each mesh in local space. A placement holds the origin and
// three orthogonal (possibly non-unit) axes in the tracer's world coordinates.
import modules from '../../assets/polar-relay/kit.json' with { type: 'json' }
import { cross, sub, unit, type Vec } from '../../../../packages/reference/src/math'
import {
  defineScene,
  type Camera,
  type Scene,
  type SceneInput,
  type Triangle,
} from '../../../../packages/reference/src/scene'
import { aircon, type Coating } from './aircon'

const kit = { ...modules, Exchanger: aircon }

export const finishes = {
  snow: [0.81, 0.88, 0.92],
  frost: [0.62, 0.73, 0.78],
  enamel: [0.49, 0.59, 0.62],
  patch: [0.37, 0.47, 0.51],
  steel: [0.22, 0.32, 0.37],
  zinc: [0.28, 0.37, 0.4],
  iron: [0.065, 0.13, 0.16],
  rubber: [0.024, 0.043, 0.057],
  glass: [0.055, 0.14, 0.19],
  ochre: [0.59, 0.29, 0.04],
  oxide: [0.57, 0.046, 0.016],
  casing: [0.45, 0.45, 0.45],
  guard: [0.56, 0.43, 0.26],
  impeller: [0.036, 0.034, 0.031],
} as const
export type Finish = keyof typeof finishes
export const materials = Object.keys(finishes) as Finish[]
export const materialId = (key: Finish) => materials.indexOf(key)
export type Model = keyof typeof kit | 'Block' | 'Cylinder'
export type Placement<Name extends string = Model> = Readonly<{
  model: Name
  p: Vec
  u: Vec
  v: Vec
  w: Vec
  material: number
  tag: string
  first: number
  wear?: number
}>
export type Station = Readonly<{
  scene: Scene
  library: Readonly<Record<Model, Scene>>
  placements: readonly Placement[]
  baseTags: readonly string[]
  triangles: number
  coating?: Coating
}>

function libraryMesh(camera: Camera, vertices: Vec[], triangles: SceneInput['triangles']) {
  return defineScene({
    camera,
    vertices,
    triangles,
    materials: Object.values(finishes),
    lights: [],
    environment: [0, 0, 0],
  })
}

function extrusion(camera: Camera, rim: Vec[]) {
  const n = rim.length
  const vertices = rim.concat(rim.map(([x, y]) => [x, y, 1] as Vec))
  const triangles: SceneInput['triangles'][number][] = []
  function face(a: number, b: number, c: number) {
    triangles.push({ indices: [a, b, c], material: 0 })
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    face(i, j, j + n)
    face(i, j + n, i + n)
  }
  for (let i = 1; i < n - 1; i++) {
    face(0, i + 1, i)
    face(n, n + i, n + i + 1)
  }
  return libraryMesh(camera, vertices, triangles)
}

export function library(camera: Camera) {
  function imported(name: keyof typeof kit) {
    const { vertices, triangles, materials: slots } = kit[name]
    return libraryMesh(
      camera,
      vertices.map(([x, y, z]) => [x, y, z]),
      triangles.map(([a, b, c, i]) => ({
        indices: [a, b, c],
        material: materialId(slots[i] as Finish),
      })),
    )
  }
  return Object.freeze({
    Block: extrusion(camera, [
      [0, 0, 0],
      [1, 0, 0],
      [1, 1, 0],
      [0, 1, 0],
    ]),
    Cylinder: extrusion(
      camera,
      Array.from({ length: 12 }, (_, i) => [
        Math.cos((i * Math.PI) / 6),
        Math.sin((i * Math.PI) / 6),
        0,
      ]),
    ),
    Hatch: imported('Hatch'),
    Exchanger: imported('Exchanger'),
    Winch: imported('Winch'),
    Shelter: imported('Shelter'),
    Receiver: imported('Receiver'),
  })
}

export function transform({ p, u, v, w }: Placement<string>, [x, y, z]: Vec): Vec {
  return [
    p[0] + u[0] * x + v[0] * y + w[0] * z,
    p[1] + u[1] * x + v[1] * y + w[1] * z,
    p[2] + u[2] * x + v[2] * y + w[2] * z,
  ]
}

export function transformFace(placement: Placement<string>, source: Triangle): Triangle {
  const a = transform(placement, source.a)
  const b = transform(placement, source.b)
  const c = transform(placement, source.c)
  return {
    a,
    b,
    c,
    id: placement.first + source.id,
    material: placement.material < 0 ? source.material : placement.material,
    light: -1,
    normal: unit(cross(sub(b, a), sub(c, a))),
  }
}

// Expanded only by the independent validation path. It also provides a
// deliberately slow baseline for traversal time and storage comparisons.
export function expand(station: Station) {
  const faces = station.scene.faces.slice()
  for (const item of station.placements) {
    for (const face of station.library[item.model].faces) faces.push(transformFace(item, face))
  }
  return faces
}

export function instanceData(station: Station) {
  const meshes = Object.fromEntries(
    Object.entries(station.library).map(([key, { data }]) => [
      key,
      { vertices: data.vertices, triangles: data.triangles },
    ]),
  )
  return { meshes, placements: station.placements, coatings: station.coating?.hashes }
}
