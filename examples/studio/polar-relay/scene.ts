// Packed controls for every renderer. A bank of material indices separates
// imported UVs, world-space tiling and emitters, independent of draw order.
import {
  add,
  cross,
  dot,
  length,
  scale,
  sub,
  unit,
  type Vec,
} from '../../../packages/reference/src/math'
import type { Camera } from '../../../packages/reference/src/scene'
import type { Placement } from './reference/instances'
import type { Archive } from './archive'
import type { Fixture } from './layout'
export const survey = { x: -24, d: -2, width: 88, length: 77, size: 2048 } as const
export const paint = 32
export const lights = 64
export const panel = paint + 11
export const tread = paint + 12
export const packSnow = paint + 13
export const ridge = paint + 14
export function coating(p: Placement) {
  if (p.material < 0) return -1
  if (p.tag === 'deck') return packSnow
  if (
    p.tag === 'rooftop' &&
    (p.material === 4 || p.material === 3) &&
    Math.max(Math.abs(p.v[1]), Math.abs(p.u[1]), Math.abs(p.w[1])) > 0.35
  )
    return panel
  if (p.tag === 'stairs' && p.material === 3) return tread
  return paint + p.material
}
export type Atlas = {
  size: number
  count: number
  layers: { name: string; asset: string; layer: number; glass?: boolean; emission?: string }[]
}
export type Library = { fields: Atlas; finishes: Atlas }
export type Instance = Fixture & { override?: number }
export type Group = { offset: number; count: number }
export type Lamp = { p: Vec; n: Vec; rgb: Vec; area: number }
export type Payload = {
  archive: Archive
  library: Library
  vertices: number
  groups: Record<string, Group>
  instances: Instance[]
  cameras: Record<string, Camera>
  lamps: Lamp[]
  palette: readonly Vec[]
  bytes: { base: string; hardware: string; exposure: string; finishes: string; fields: string }
}
export const near = 0.055,
  far = 360
export function lens(c: Camera, w: number, h: number) {
  const z = unit(sub(c.target, c.eye)),
    x = unit(cross(z, [0, 1, 0])),
    y = cross(x, z)
  const fy = 1 / Math.tan((c.fovY * Math.PI) / 360),
    fx = (fy * h) / w
  const planes = [
    add(z, scale(x, fx)),
    sub(z, scale(x, fx)),
    add(z, scale(y, fy)),
    sub(z, scale(y, fy)),
    z,
    scale(z, -1),
  ]
  function visible(item: Instance) {
    const d = sub(item.p, c.eye)
    for (let i = 0; i < 6; i++) {
      const n = planes[i]
      const radius =
        (Math.abs(dot(item.u, n)) + Math.abs(dot(item.v, n)) + Math.abs(dot(item.w, n))) * 0.5
      if (dot(n, d) + radius < (i === 4 ? near : i === 5 ? -far : 0) - 0.004 * length(n)) return false
    }
    return true
  }
  function ray(s: number, t: number) {
    return unit(add(z, add(scale(x, (2 * s - 1) / fx), scale(y, (1 - 2 * t) / fy))))
  }
  return { x, y, z, fx, fy, p: c.eye, focal: fy * h * 0.5, visible, ray }
}
