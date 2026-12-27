// Offline studio for the gallery. Use the actual display triangles, not a second model.
import type { ModelArtifact } from '../../../packages/engine/src/modeling/index.js'
import { bvh } from '../../../packages/reference/src/bvh.js'
import { pinhole } from '../../../packages/reference/src/camera.js'
import { add, at, cross, dot, scale, sub, unit, type Vec } from '../../../packages/reference/src/math.js'
import { defineScene, type Camera, type SceneInput } from '../../../packages/reference/src/scene.js'
import { offset } from '../../../packages/reference/src/intersect.js'
import type { Image } from '../../../packages/reference/src/film.js'

export function geometry(artifact: ModelArtifact) {
  const vertices: Vec[] = [],
    materials: Vec[] = [],
    triangles: SceneInput['triangles'][number][] = []
  for (const { matrix: m, mesh, tint } of artifact.instances) {
    const first = vertices.length
    const material = materials.push([tint[0], tint[1], tint[2]]) - 1
    for (let k = 0; k < mesh.positions.length; k += 3) {
      const axis = (i: number) =>
        m[9 + i] +
        m[i] * mesh.positions[k] +
        m[i + 3] * mesh.positions[k + 1] +
        m[i + 6] * mesh.positions[k + 2]
      vertices.push([axis(0), axis(1), axis(2)])
    }
    for (let k = 0; k < mesh.indices.length; k += 3) {
      const { indices: t } = mesh
      triangles.push({ material, indices: [first + t[k], first + t[k + 1], first + t[k + 2]] })
    }
  }
  return { vertices, materials, triangles }
}
type Geometry = ReturnType<typeof geometry>

/** One camera for both revisions. Fit by projecting all vertices onto its right and up axes. */
export function frame(models: Geometry[], direction: Vec): Camera {
  const z = unit(direction),
    x = unit(cross([0, 1, 0], z)),
    y = cross(z, x)
  const points = models.flatMap((m) => m.vertices)
  const center = (axis: Vec) => {
    let lo = Infinity,
      hi = -Infinity
    for (const p of points) {
      const v = dot(p, axis)
      lo = Math.min(lo, v)
      hi = Math.max(hi, v)
    }
    return scale(axis, (lo + hi) / 2)
  }
  const target = add(add(center(x), center(y)), center(z))
  const fovY = 18
  const pitch = 0.84 * Math.tan((fovY * Math.PI) / 360)
  let distance = 0
  for (const p of points) {
    const d = sub(p, target)
    distance = Math.max(distance, dot(d, z) + Math.max(Math.abs(dot(d, x)), Math.abs(dot(d, y))) / pitch)
  }
  return { target, eye: add(target, scale(z, distance)), fovY }
}

export function render(model: Geometry, camera: Camera, size: number, grid = 2): Image {
  const scene = defineScene({ ...model, camera, environment: [0, 0, 0], lights: [] })
  const index = bvh(scene.faces),
    ray = pinhole(camera, size, size)
  const rgb = new Float64Array(size * size * 3)
  const front = unit(sub(camera.eye, camera.target)),
    right = unit(cross([0, 1, 0], front))
  const key = unit(add(sub(front, scale(right, 1.15)), [0, 1.7, 0]))
  const rim = unit(add(sub(right, front), [0, 0.75, 0]))
  const fill = unit(add(right, [0, 0.25, 0]))
  const span = dot(sub(camera.eye, camera.target), front) * 0.32
  const n = grid * grid
  // Stratify a soft key across the subpixel samples. Fade distant floor shadows.
  const lights = Array.from({ length: n * 3 }, (_, i) => {
    const theta = i * 2.3999632297
    const r = 0.29 * Math.sqrt((i + 0.5) / (3 * n))
    return unit(add(key, add(scale(right, r * Math.cos(theta)), scale(front, r * Math.sin(theta)))))
  })
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const k = (y * size + x) * 3
      for (let j = 0; j < n; j++) {
        const r = ray(x, y, ((j % grid) + 0.5) / grid, (Math.floor(j / grid) + 0.5) / grid)
        const hit = index.closest(r)
        if (!hit) {
          const base = 0.76 + (0.16 * y) / size
          let light = base
          if (r.direction[1] < 0) {
            const p = at(r, -r.origin[1] / r.direction[1])
            for (let l = 0; l < 3; l++) {
              const shadow = index.closest(
                { origin: p, direction: lights[j + l * n] },
                span,
                span * 1e-6,
              )
              if (shadow) light -= (base * 0.52 * Math.exp((-shadow.t * 5) / span)) / 3
            }
          }
          rgb[k] += (light * 0.93) / n
          rgb[k + 1] += (light * 0.96) / n
          rgb[k + 2] += light / n
          continue
        }
        const normal = hit.face.normal
        const origin = offset(at(r, hit.t), normal)
        const lit = dot(normal, key) > 0 && !index.occluded({ origin, direction: key }, span * 2)
        const diffuse = lit ? Math.max(0, dot(normal, key)) : 0
        const ambient = 0.37 + 0.13 * normal[1] + 0.14 * Math.max(0, dot(fill, normal))
        const edge = Math.max(0, dot(normal, rim))
        const glint =
          (lit ? 0.15 * Math.pow(Math.max(0, dot(normal, unit(sub(key, r.direction)))), 40) : 0) +
          0.07 * edge ** 4
        const paint = scene.data.materials[hit.face.material]
        for (let c = 0; c < 3; c++) {
          const value =
            paint[c] * (ambient * (0.95 + 0.05 * c) + diffuse * (0.68 - 0.035 * c) + 0.54 * edge) + glint
          rgb[k + c] += value / n
        }
      }
    }
  return { width: size, height: size, rgb }
}
