import { pinhole } from '../../../../packages/reference/src/camera'
import { dimensions } from '../../../../packages/reference/src/film'
import type { Intersector } from '../../../../packages/reference/src/intersect'
import { dot, type Vec } from '../../../../packages/reference/src/math'
import type { Station } from './instances'
import { frame } from './station'

export type Primary = ReturnType<typeof capture>

export function faceLabels(station: Station) {
  const names = [...new Set(['sky', ...station.baseTags, ...station.placements.map((p) => p.tag)])]
  const labels = new Uint16Array(station.triangles)
  station.baseTags.forEach((tag, i) => {
    labels[i] = names.indexOf(tag)
  })
  for (const p of station.placements) {
    labels.fill(names.indexOf(p.tag), p.first, p.first + station.library[p.model].faces.length)
  }
  return { names, labels }
}

// Measured at the first visible surface. No inferred world-space markers,
// transparency, exposure or display effects enter the geometry comparison.
export function capture(
  station: Station,
  index: Intersector,
  { width, height }: { width: number; height: number } = frame,
  u = 0.5,
  v = 0.5,
) {
  const { names, labels } = faceLabels(station)
  const size = dimensions(width, height)
  const depth = new Float64Array(size)
  const groups = new Uint16Array(size)
  const material = new Int16Array(size).fill(-1)
  const normal = new Float32Array(size * 3)
  const coatings = new Map<number, Vec>()
  const camera = pinhole(station.scene.data.camera, width, height)
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      const ray = camera(x, y, u, v)
      const hit = index.closest(ray)
      if (!hit) continue
      const { face, t } = hit
      if (hit.albedo) coatings.set(i, hit.albedo)
      depth[i] = t
      groups[i] = labels[face.id]
      material[i] = face.material
      const dir = dot(face.normal, ray.direction) > 0 ? -1 : 1
      for (let k = 0; k < 3; k++) normal[3 * i + k] = dir * face.normal[k]
    }
  }
  return { width, height, names, depth, groups, material, normal, coatings, u, v }
}
