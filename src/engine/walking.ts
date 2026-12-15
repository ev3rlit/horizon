import type { Boulder } from './rocks.js'
import { smooth } from './time.js'

type Surface = (x: number, z: number) => number
type Roof = {
  x: number
  z: number
  top: number
  ex: number
  ez: number
  co: number
  si: number
  apron: number
}

// A conservative envelope for the scanned unit boxes. Undo yaw at query
// time. Include pitch and roll in the extents in rockBatch's YXZ order.
// The small step allowance keeps loose shingle out of the walk camera.
// Neither the survey nor the physical water level ever moves.
export function walkingSurface(floor: Surface, rocks: readonly Boulder[]): Surface {
  if (!rocks.length) return floor
  const grids = new Map<number, Map<number, Roof[]>>()
  const index = (x: number, z: number) => x * 65536 + z
  for (const {
    center: [x, y, z],
    scale: [w, h, d],
    tilt,
    yaw,
  } of rocks) {
    const roll = tilt * 0.47
    const sr = Math.abs(Math.sin(roll)),
      cr = Math.abs(Math.cos(roll))
    const st = Math.abs(Math.sin(tilt)),
      ct = Math.abs(Math.cos(tilt))
    const vertical = sr * w + cr * h
    const ex = (cr * w + sr * h) * 0.5
    const ez = (st * vertical + ct * d) * 0.5
    const ey = (ct * vertical + st * d) * 0.5
    const apron = 0.74 + ey * 1.13
    const reach = apron + Math.hypot(ex, ez)
    const roof = { x, z, top: y + ey - 0.34, ex, ez, co: Math.cos(yaw), si: Math.sin(yaw), apron }
    // Each stone reaches at most nine cells, including large outcrops.
    const span = 2 ** Math.max(3, Math.ceil(Math.log2(reach)))
    let grid = grids.get(span)
    if (!grid) grids.set(span, (grid = new Map()))
    for (let j = Math.floor((z - reach) / span); j <= Math.floor((z + reach) / span); j++)
      for (let i = Math.floor((x - reach) / span); i <= Math.floor((x + reach) / span); i++) {
        const k = index(i, j),
          list = grid.get(k)
        if (list) list.push(roof)
        else grid.set(k, [roof])
      }
  }
  return (x, z) => {
    const base = floor(x, z)
    let y = base
    for (const [span, grid] of grids) {
      const patches = grid.get(index(Math.floor(x / span), Math.floor(z / span)))
      if (!patches) continue
      for (const r of patches) {
        if (y >= r.top) continue
        const dx = x - r.x,
          dz = z - r.z
        const u = Math.max(0, Math.abs(r.co * dx - r.si * dz) - r.ex)
        const v = Math.max(0, Math.abs(r.si * dx + r.co * dz) - r.ez)
        const distance = Math.sqrt(u * u + v * v)
        const candidate = base + (r.top - base) * (1 - smooth(0, r.apron, distance))
        y = Math.max(y, candidate)
      }
    }
    return y
  }
}
