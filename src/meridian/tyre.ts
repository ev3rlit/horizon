import type { V } from './world'

// The printed pitch in shapedSalt/surface is 2π/54.24 metres along the arc.
// Four staggered chevron blocks make each repeat, from crown to shoulder.
export const repeats = 34
export const rollingRadius = repeats / 54.24
export const truckYaw = 0.294
export const gauge = 1.09
// A reverse turn between two tangent straights. The parked vehicle is
// 8.35 m beyond the curve on the upper tangent. Keep the track centre,
// the eroded bank and the six contact points in a common frame.
const approach = 14.55
const runout = 8.35
const dx = Math.cos(truckYaw),
  dz = Math.sin(truckYaw)
const radius = (43 - approach - runout * dz) / (1 + dx)
const cx = 3 - dx * runout + dz * radius
const cz = approach + radius
export const bend = [cx, cz, radius, gauge] as const
export function returnPath(x: number, z: number) {
  const a = x - cx,
    b = z - cz
  const along = a * dx + b * dz
  if (b <= 0 && a > 0) return -b - radius
  if (b > 0 && along > 0) return b * dx - a * dz - radius
  return Math.hypot(a, b) - radius
}
type Face = (a: V, b: V, c: V, d: V, n: V, m: number) => void
export function treads(x: number, side: number, quad: Face) {
  const radius = rollingRadius
  const angular = (Math.PI * 2) / repeats
  // A block has a narrow crown chamfer, a drafted base and a lower shoulder.
  // Turn the normals outwards even on the mirrored wheel.
  function facet(a: V, b: V, c: V, d: V, center: V) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]]
    const n: V = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
    const out = n[0] * (a[0] - center[0]) + n[1] * (a[1] - center[1]) + n[2] * (a[2] - center[2])
    const r = Math.sign(out) / Math.hypot(...n)
    quad(a, b, c, d, [n[0] * r, n[1] * r, n[2] * r], 11)
  }
  for (let j = 0; j < repeats; j++) {
    const angle = (j + 0.26 * x + 0.12 * side) * angular
    for (const sign of [-1, 1])
      for (const shoulder of [false, true]) {
        const z = sign * (shoulder ? 0.153 : 0.052)
        function at(dc: number, across: number, height: number): V {
          const notch = shoulder ? 1.2 * sign : 0
          const a = angle + dc - (17.9 * Math.abs(across) + notch) / repeats
          const r = height - (shoulder ? (0.016 * (Math.abs(across) - 0.1)) / 0.1 : 0)
          return [x + r * Math.cos(a), 0.62 + r * Math.sin(a), 43 + side * (gauge + across)]
        }
        function level(half: number, width: number, r: number) {
          return [
            at(-half, z - width, r),
            at(half, z - width, r),
            at(half, z + width, r),
            at(-half, z + width, r),
          ]
        }
        const bottom = level(0.071, 0.051, radius - 0.047)
        const bevel = level(0.062, 0.046, radius - 0.0045)
        const top = level(0.054, 0.041, radius)
        const mid = at(0, z, radius - 0.021)
        for (let i = 0; i < 4; i++) {
          const k = (i + 1) % 4
          facet(bottom[i], bottom[k], bevel[k], bevel[i], mid)
          facet(bevel[i], bevel[k], top[k], top[i], mid)
        }
        facet(top[0], top[1], top[2], top[3], mid)
      }
  }
}
