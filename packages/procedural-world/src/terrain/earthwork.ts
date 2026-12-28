import { createRaster } from '@everlight/rendering/features'
import { traceOutlet, type Basin } from './basin.js'
import type { Graded } from './grade.js'
import { fail } from './roads.js'

// The flood raster has 8m cells. Preserve a sub-cell engineered connection
// only between surveyed mouths, while keeping the top surface driveable.
export function connectWash(land: Basin, g: Graded, at: string, diameter: number) {
  const road = g.main
  const p = road.anchors.find((a) => a.id === at)
  if (!p) fail('drainage', 'missing crossing', at)
  const reach = road.laneM + road.shoulderM + 4
  const a = road.point(p.s, -reach),
    b = road.point(p.s, reach)
  const { data, origin, columns, rows, spacing } = land.raster
  const ix = (x: number) => Math.round((x - origin[0]) / spacing),
    iz = (z: number) => Math.round((z - origin[1]) / spacing)
  const j = iz(p.z),
    z = origin[1] + j * spacing
  const inlet = land.original(a.x, z),
    outlet = land.original(b.x, z)
  if (!(diameter > 0 && inlet > outlet && inlet + diameter < p.y - 0.15))
    fail('drainage', 'culvert blocked, flooded or reversed', at)
  const bed = data.slice()
  for (let row = Math.max(0, iz(g.area.minZ)); row < Math.min(rows, iz(g.area.maxZ) + 1); row++)
    for (let col = Math.max(0, ix(g.area.minX)); col < Math.min(columns, ix(g.area.maxX) + 1); col++) {
      const x = origin[0] + col * spacing
      const k = row * columns + col
      if (row === j && Math.abs(x - p.x) <= reach + spacing) continue
      bed[k] = g.height(x, origin[1] + row * spacing)
    }
  const down = traceOutlet(land, createRaster(land.raster, bed))
  if (down !== land.outletIndex) fail('drainage', 'earthworks changed outfall', at)
  return { at, diameter, inlet: { x: a.x, y: inlet, z }, outlet: { x: b.x, y: outlet, z }, down }
}

// Sweep only cells intersecting the works' influence. One world-aligned grid
// covers the union so T junctions, pads and overlapping batters count once.
export function earthwork(g: Graded, step = 0.5) {
  if (![0.5, 0.25, 0.125].includes(step)) fail('budget', 'unsupported earthwork resolution', 'grade')
  let cut = 0,
    fill = 0
  const { area, original, height } = g
  const ranges = new Map<number, number[]>()
  for (const road of [g.main, g.side]) {
    for (const p of road.sections) {
      const k = Math.floor(p.z / 16)
      for (let j = k - 4; j <= k + 4; j++) {
        const range = ranges.get(j) ?? [Infinity, -Infinity]
        range[0] = Math.min(range[0], p.x - 64)
        range[1] = Math.max(range[1], p.x + 64)
        ranges.set(j, range)
      }
    }
  }
  for (
    let j = Math.floor((g.pad.minXZ[1] - 64) / 16);
    j <= Math.floor((g.pad.maxXZ[1] + 64) / 16);
    j++
  ) {
    const r = ranges.get(j) ?? [Infinity, -Infinity]
    ranges.set(j, [Math.min(r[0], g.pad.minXZ[0] - 64), Math.max(r[1], g.pad.maxXZ[0] + 64)])
  }
  for (let z = area.minZ + step / 2; z < area.maxZ; z += step) {
    const r = ranges.get(Math.floor(z / 16))
    if (!r) continue
    for (let x = Math.floor(r[0] / step) * step + step / 2; x < r[1]; x += step) {
      const diff = height(x, z) - original(x, z)
      if (diff > 0) fill += diff
      else cut -= diff
    }
  }
  return { cut: cut * step * step, fill: fill * step * step, step }
}
