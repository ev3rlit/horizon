// Horizontal distances along the camera's bearing. The ground and the
// visibility predicate use the actual selected triangles, not the DSM.
import { Vector3 } from 'three'
import { geometryKeys, surfaceAt } from 'everlight-engine/core'
import { compileExample } from '../../examples/compile.mjs'
import { camera, terrainRay } from '../motion/geometry.mjs'
import { width, height } from './views.mjs'

export const scales = [100, 1000, 8000]
export const steps = 400
const round = (value) => Number(value.toFixed(5))

export function crossSection(pose, terrain, level, intercept = terrainRay(terrain)) {
  const view = camera(pose, width, height)
  const eye = view.eye
  const centre = view.direction(width / 2, height / 2)
  const bearing = centre.clone().setY(0).normalize()
  if (bearing.lengthSq() < 0.5) throw Error('수평으로 시선을 돌려 주세요.')
  const y0 = eye.y,
    sea = level ?? -Infinity
  if (y0 <= Math.max(sea, surfaceAt(terrain, eye.x, eye.z))) throw Error('지표 위에서 시작해야 합니다.')
  const point = new Vector3()
  const direction = new Vector3()
  const boundary = (start, component) =>
    component === 0 ? Infinity : (Math.sign(component) * 16000 - start) / component
  // The fourth scale reaches just inside the finite edge of this DEM.
  const edge = Math.floor(Math.min(boundary(eye.x, bearing.x), boundary(eye.z, bearing.z)))
  const intervals = [...scales, edge].map((range) => {
    const samples = []
    for (let i = 0; i <= steps; i++) {
      const r = (range * i) / steps
      point.copy(eye).addScaledVector(bearing, r)
      if (Math.max(Math.abs(point.x), Math.abs(point.z)) > 16000) break
      const bed = surfaceAt(terrain, point.x, point.z)
      point.y = Math.max(sea, bed)
      // The ray starts above the water and its endpoint never goes below
      // the water plane. Only a terrain face can block the open segment.
      const length = point.distanceTo(eye)
      const first = intercept(eye, direction.copy(point).sub(eye).normalize())
      const projected = view.project(point)
      const occluded = first && eye.distanceTo(first) < length - 0.001
      const obstruction = occluded ? round(Math.hypot(first.x - eye.x, first.z - eye.z)) : null
      const pixel = projected && projected[1] >= 0 && projected[1] < height ? round(projected[1]) : null
      // [bed elevation, continuous image ordinate, distance to blocker].
      // Keep off-camera and occluded samples separate for diagnosis.
      samples.push([round(bed), pixel, obstruction])
    }
    if (samples.length < 2) throw Error('표고 지도의 가장자리를 벗어났습니다.')
    return { range, samples }
  })
  const pitch = Math.asin(centre.y)
  const clearance = y0 - Math.max(sea, intervals[0].samples[0][0])
  // Reverse the query: each scanline casts a ray through the image centre.
  // Leave its horizontal distance continuous. Do not snap to a plot sample.
  const sight = Array.from({ length: height }, (_, i) => {
    const ray = view.direction(width / 2, i + 0.5)
    const hit = intercept(eye, ray)
    if (ray.y < 0 && level != null) {
      const t = (sea - y0) / ray.y
      if (!hit || t < eye.distanceTo(hit)) {
        const p = point.copy(eye).addScaledVector(ray, t)
        if (Math.max(Math.abs(p.x), Math.abs(p.z)) <= 16000) {
          const bed = surfaceAt(terrain, p.x, p.z)
          if (bed < sea) return [round(Math.hypot(p.x - eye.x, p.z - eye.z)), round(bed)]
        }
      }
    }
    return hit && view.project(hit)
      ? [round(Math.hypot(hit.x - eye.x, hit.z - eye.z)), round(hit.y)]
      : null
  })
  return { pitch, clearance: round(clearance), level: level ?? null, intervals, sight }
}

// Reuse one acceleration structure while the entire terrain key agrees.
// Releasing a group before the next keeps the full DEM set out of RAM.
export async function survey(shots) {
  const rows = new Map()
  const groups = Map.groupBy(shots, (item) => geometryKeys(item.world).terrain)
  for (const entries of groups.values()) {
    const { terrain } = await compileExample(entries[0].world)
    const hit = terrainRay(terrain)
    for (const { info, world } of entries) {
      rows.set(info.id, crossSection(info.pose, terrain, world.water?.level, hit))
    }
  }
  return shots.map(({ info }) => rows.get(info.id))
}
