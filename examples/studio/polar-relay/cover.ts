// Top-down orthographic exposure. The numbers are metres above datum,
// including negative elevations under the bridge. X goes east, D north.
import { add, cross, dot, length, scale, unit, type Vec } from '../../../packages/reference/src/math'
import type { Station } from './reference/instances'
import { transform } from './reference/instances'
import { type Archive, readCut, vertex } from './archive'
import { centre, retained, type Layout } from './layout'

import { survey } from './scene'
export { survey }
const size = survey.size
export function topMap(station: Station, layout: Layout, archive: Archive, source: Uint8Array) {
  const heights = new Float32Array(size * size).fill(-40)
  function triangle(a: Vec, b: Vec, c: Vec) {
    const ax = ((a[0] - survey.x) * size) / survey.width - 0.5,
      az = ((-a[2] - survey.d) * size) / survey.length - 0.5
    const bx = ((b[0] - a[0]) * size) / survey.width,
      bz = ((a[2] - b[2]) * size) / survey.length
    const cx = ((c[0] - a[0]) * size) / survey.width,
      cz = ((a[2] - c[2]) * size) / survey.length
    const det = bx * cz - bz * cx
    if (Math.abs(det) < 1e-7) return
    const x0 = Math.max(0, Math.ceil(ax + Math.min(0, bx, cx)))
    const x1 = Math.min(size - 1, Math.floor(ax + Math.max(0, bx, cx)))
    const z0 = Math.max(0, Math.ceil(az + Math.min(0, bz, cz)))
    const z1 = Math.min(size - 1, Math.floor(az + Math.max(0, bz, cz)))
    for (let j = z0; j <= z1; j++)
      for (let i = x0; i <= x1; i++) {
        const s = ((i - ax) * cz - (j - az) * cx) / det,
          t = ((j - az) * bx - (i - ax) * bz) / det
        if (s < 0 || t < 0 || s + t > 1) continue
        const y = a[1] + s * (b[1] - a[1]) + t * (c[1] - a[1])
        if (y > heights[j * size + i]) heights[j * size + i] = y
      }
  }
  for (const { a, b, c, light } of station.scene.faces) if (light < 0) triangle(a, b, c)
  for (const p of retained(station, layout)) {
    const model = station.library[p.model].data
    const points = model.vertices.map((v) => transform(p, v))
    for (const {
      indices: [a, b, c],
    } of model.triangles)
      triangle(points[a], points[b], points[c])
  }
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength)
  const cache = new Map<string, { positions: Vec[]; indices: Uint16Array }>()
  for (const fixture of layout.fixtures) {
    const part = archive.parts[fixture.name]
    let data = cache.get(fixture.name)
    if (!data) {
      const positions = Array.from({ length: part.count }, (_, i): Vec => {
        const p = vertex(view, part, i).position
        return [p[0] / part.size[0], p[1] / part.size[1], p[2] / part.size[2]]
      })
      data = { positions, indices: readCut(source.subarray(archive.vertexBytes), part, 0) }
      cache.set(fixture.name, data)
    }
    const { p, u, v, w } = fixture
    const points = data.positions.map(([x, y, z]) =>
      add(p, add(scale(u, x), add(scale(v, y), scale(w, z)))),
    )
    const ids = data.indices
    for (let i = 0; i < ids.length; i += 3)
      triangle(points[ids[i]], points[ids[i + 1]], points[ids[i + 2]])
  }
  // At two millimetres per step, one uint16 covers -40…91 metres.
  return Uint16Array.from(heights, (h) => Math.round((h + 40) * 500))
}
export function exposed(map: Uint16Array, p: Vec, tolerance = 0.055) {
  const i = Math.floor((size * (p[0] - survey.x)) / survey.width),
    j = Math.floor((size * (-p[2] - survey.d)) / survey.length)
  if (i < 0 || j < 0 || i >= size || j >= size) return true
  return map[j * size + i] * 0.002 - 40 <= p[1] + tolerance
}

// Snow cornices soften the silhouette of the exposed ledges. The shell
// is one indexed batch. Other up-facing surfaces use the same exposure map.
export function cornices(station: Station, layout: Layout, map: Uint16Array) {
  const vertices: Vec[] = [],
    triangles: number[][] = []
  let patches = 0
  // A section is shared only by adjacent exposed strips. Avoid loose
  // vertices at either end of a gap, and leave the recesses in shadow.
  function ridge(mid: Vec, axis: Vec, across: Vec, seed: number, thickness?: number, tread = false) {
    let a = axis,
      b = across
    if (length(b) > length(a)) [a, b] = [b, a]
    const long = length(a),
      wide = length(b)
    if (long < 0.23 || wide < 0.022 || (wide < 0.04 && -mid[2] > 27)) return
    if (dot(cross(a, b), [0, 1, 0]) < 0) b = scale(b, -1)
    const count = tread ? 8 : Math.max(1, Math.min(36, Math.ceil(long / (wide < 0.2 ? 0.98 : 1.4))))
    const thick = thickness ?? Math.min(0.102, 0.014 + 0.19 * wide)
    const wideAxis = scale(b, 1 + Math.min(0.2, 0.018 / wide))
    const profile = wide > 0.32 ? [-0.5, -0.42, 0.42, 0.5] : [-0.5, 0, 0.5]
    const along = (j: number) => add(mid, scale(a, (j / count - 0.5) * 0.997))
    function row(j: number) {
      const point = along(j)
      const start = vertices.length
      const boots = tread && Math.abs(Math.abs(j / count - 0.5) - 0.16) < 0.13
      const height = thick * (boots ? 0.12 : 0.83 + 0.17 * Math.sin(j * 4.1 + seed * 2.69))
      for (const f of profile) {
        const edge = Math.abs(f) === 0.5
        const h = edge ? -0.003 : height * (0.89 + 0.11 * Math.sin(j * 7.1 + f * 5.3 + seed))
        vertices.push(add(add(point, scale(wideAxis, f)), [0, h, 0]))
      }
      return start
    }
    let prior = -1
    for (let j = 0; j < count; j++) {
      if (!exposed(map, along(j + 0.5), wide > 0.32 ? 0.009 : 0.032)) {
        prior = -1
        continue
      }
      if (prior < 0) prior = row(j)
      const start = row(j + 1)
      for (let k = 0; k + 1 < profile.length; k++) {
        const f = prior + k,
          q = start + k
        triangles.push([f, q, q + 1], [f, q + 1, f + 1])
      }
      prior = start
      patches++
    }
  }
  for (const [i, p] of retained(station, layout).entries()) {
    if (
      p.model !== 'Block' ||
      (p.tag === 'stairs' && Math.abs(length(p.u) - 2.73) < 0.001) ||
      p.material === 0 ||
      p.material === 8
    )
      continue
    const axes = [p.u, p.v, p.w].sort((a, b) => Math.abs(unit(b)[1]) - Math.abs(unit(a)[1]))
    const vertical = axes[0]
    if (Math.abs(unit(vertical)[1]) < 0.84) continue
    const mid = add(centre(p), scale(vertical, Math.sign(vertical[1]) * 0.5))
    if (mid[1] < 0.02 || mid[1] > 15 || -mid[2] > 65) continue
    ridge(mid, axes[1], axes[2], i)
  }
  // Height, forward offset and lid extents in the measured local bounds.
  // Leave grilles, shafts, lamps and open tool boxes unobstructed.
  const lids: Record<string, number[]> = {
    Cabinet: [0.5, -0.01, 0.97, 0.95, 0.053],
    Condenser: [0.5, 0.089, 0.86, 0.63, 0.039],
    Duct: [0.44, 0, 0.93, 0.91, 0.094],
    Vent: [0.464, 0.09, 0.97, 0.75, 0.022],
    Door: [0.495, 0.2, 1, 0.52, 0.042],
    Camera: [0.479, 0.1, 0.92, 0.65, 0.024],
    Window: [0.49, 0.08, 0.97, 0.84, 0.034],
    Landing: [0.487, -0.074, 0.98, 0.78, 0.046],
  }
  for (const [i, item] of layout.fixtures.entries()) {
    const { name, p, u, v, w } = item
    if (lids[name]) {
      const [h, z, xSize, zSize, height] = lids[name]
      ridge(add(p, add(scale(v, h), scale(w, z))), scale(u, xSize), scale(w, zSize), i, height)
    } else if (name === 'Steps') {
      for (let k = 0; k < 15; k++) {
        const mid = add(p, add(scale(u, -0.409 + 0.0621 * k), scale(v, -0.43 + 0.06445 * k)))
        ridge(mid, scale(w, 0.87), scale(u, 0.051), i + k, 0.035, true)
      }
    } else if (name === 'Drum') {
      const top = add(p, scale(v, 0.49))
      if (!exposed(map, top)) continue
      const start = vertices.length
      vertices.push(add(top, [0, 0.061, 0]))
      for (let j = 0; j < 12; j++) {
        const a = (j * Math.PI) / 6
        vertices.push(
          add(
            add(top, scale(u, 0.482 * Math.cos(a))),
            add(scale(w, -0.482 * Math.sin(a)), [0, 0.004, 0]),
          ),
        )
        triangles.push([start, start + j + 1, start + 1 + ((j + 1) % 12)])
      }
      patches++
    }
  }
  return { vertices, triangles, patches }
}
