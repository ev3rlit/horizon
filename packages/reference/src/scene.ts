import { z } from 'zod'
import { add, cross, dot, length, sub, unit, type Vec } from './math'

const xyz = z.tuple([z.number(), z.number(), z.number()]).readonly()
const radiance = xyz.refine((v) => v.every((c) => c >= 0), 'Radiance must be non-negative')
const index = z.int().nonnegative()
const input = z
  .strictObject({
    camera: z.strictObject({ eye: xyz, target: xyz, fovY: z.number().gt(0).lt(180) }).readonly(),
    environment: radiance,
    vertices: z.array(xyz).readonly(),
    materials: z
      .array(xyz.refine((v) => v.every((c) => c >= 0 && c <= 1), 'Reflectance outside [0, 1]'))
      .readonly(),
    triangles: z
      .array(
        z
          .strictObject({
            indices: z.tuple([index, index, index]).readonly(),
            material: index,
          })
          .readonly(),
      )
      .readonly(),
    lights: z.array(z.strictObject({ corner: xyz, u: xyz, v: xyz, radiance }).readonly()).readonly(),
  })
  .readonly()

export type SceneInput = z.output<typeof input>
export type Camera = SceneInput['camera']
export type Triangle = Readonly<{
  id: number
  a: Vec
  b: Vec
  c: Vec
  normal: Vec
  material: number
  light: number // -1 for a diffuse surface
}>
export type Scene = ReturnType<typeof defineScene>

function normal(u: Vec, v: Vec, path: string) {
  const n = cross(u, v)
  const area = length(n)
  if (!(area > 0 && Number.isFinite(area))) throw new RangeError(path + ': degenerate surface')
  return Object.freeze(unit(n))
}

// Zod clones the caller's arrays. Freeze both the source data and the derived geometry, so
// camera rays, shadow rays and the light sampler cannot observe different versions of a lamp.
export function defineScene(source: SceneInput) {
  const data = input.parse(source)
  normal(sub(data.camera.target, data.camera.eye), [0, 1, 0], 'camera.target')
  const faces: Triangle[] = []
  function face(a: Vec, b: Vec, c: Vec, material: number, light: number, path: string) {
    const n = normal(sub(b, a), sub(c, a), path)
    faces.push(Object.freeze({ id: faces.length, a, b, c, material, light, normal: n }))
  }
  data.triangles.forEach(({ indices, material }, i) => {
    const path = 'triangles[' + i + ']'
    if (material >= data.materials.length) throw new RangeError(path + '.material: out of range')
    const [a, b, c] = indices.map((id, j) => {
      if (id >= data.vertices.length) throw new RangeError(path + '.indices[' + j + ']: out of range')
      return data.vertices[id]
    })
    face(a, b, c, material, -1, path)
  })
  const lights = data.lights.map((light, i) => {
    const { corner: a, u, v } = light
    const path = 'lights[' + i + ']'
    const n = normal(u, v, path)
    if (Math.abs(dot(unit(u), unit(v))) > 1e-10)
      throw new RangeError(path + ': expected orthogonal edges')
    const b = Object.freeze(add(a, u)),
      c = Object.freeze(add(b, v)),
      d = Object.freeze(add(a, v))
    const material = data.materials.length + i
    face(a, b, c, material, i, path)
    face(a, c, d, material, i, path)
    return Object.freeze({ ...light, normal: n, area: length(cross(u, v)) })
  })
  return Object.freeze({ data, faces: Object.freeze(faces), lights: Object.freeze(lights) })
}
