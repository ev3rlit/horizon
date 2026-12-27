import { sheetMesh } from '../../../packages/rendering/src/host'
import { front, type Layout } from './parameters'
import { flareWidth, type Arch } from './panels'
import { clamp, ease, mix, mm, type Press, type V } from './forming'

type Body = Pick<Layout, 'sill' | 'cowl' | 'cabEnd'>
type Skin = (y: number, z: number, offset?: number) => V
type Edge = readonly [gap: number, inset: number]

// Distance from the parting line and inward travel. A common pressing radius
// carries both doors into a 4.8 mm opening, backed by a separate jamb.
const hem: readonly Edge[] = [
  [2.4, 13],
  [2.54, 4],
  [2.8, 2.25],
  [4, 0.85],
  [6, 0.1],
  [10, 0],
]
export function closures(g: Press, d: Body, skin: Skin, top: (z: number) => number, wheel?: Arch) {
  const arch = wheel ? front + flareWidth(wheel) : front
  const first = Math.max(arch + 43, d.cowl + 148)
  const aPillar = Math.max(arch + 21, d.cowl + 82)
  const mid = d.cowl + (d.cabEnd - d.cowl) * 0.54,
    last = d.cabEnd - 85
  const sill = d.sill + 38
  function seam(i: number, t: number) {
    const bottom = 1 - ease(t * 4)
    const upper = ease((t - 0.62) / 0.38)
    switch (i) {
      case 0:
        return arch
      case 1:
        return mix(first, aPillar, upper) + 18 * bottom
      case 2:
        return mid + 18 * bottom
      case 3:
        return last - 13 * bottom - 6 * upper
      default:
        return d.cabEnd
    }
  }
  const profile = g.preview ? [hem[0], hem[2], hem[4], hem[5]] : hem
  const n = profile.length
  // Keep explicit folds at both resolutions. Only the spans between them are decimated.
  function press(i: number) {
    const door = i === 1 || i === 2
    const left = i === 0 ? 0 : n,
      right = i === 3 ? 0 : n
    const span = door ? (g.preview ? 10 : 24) : g.preview ? 5 : 12
    const run = g.preview ? 12 : 30
    const columns = left + span + right,
      rows = run + (door ? n : 0)
    g.add(
      'body',
      sheetMesh('door', {
        columns,
        rows,
        at: (u, v) => {
          const x = Math.round(clamp(u) * columns),
            y = Math.round(clamp(v) * rows)
          const t = clamp((y - (rows - run)) / run)
          const at = (edge: number) => {
            if (door) return seam(edge, t)
            const span = top(seam(edge, 0)) - d.sill
            return seam(edge, (span * t - 52) / (span - 52))
          }
          const a = at(i),
            b = at(i + 1)
          const [dist, depth] =
            x < left ? profile[x] : columns - x < right ? profile[columns - x] : [0, 0]
          const z =
            x < left
              ? a + dist
              : columns - x < right
                ? b - dist
                : mix(a + (left ? 14 : 0), b - (right ? 14 : 0), (x - left) / span)
          const [h, inset] = door && y < n ? profile[y] : [0, 0]
          const high = top(z)
          const level = door ? (y < n ? sill + h : mix(sill + 14, high, t)) : mix(d.sill, high, t)
          return mm(skin(level, z, -Math.max(depth, inset)))
        },
      }),
    )
  }
  function aperture() {
    press(0)
    press(3)
    const start = seam(1, 0),
      end = seam(3, 0)
    g.sheet('body', 42, 7, (u, v) => {
      const y = d.sill + (38 - 2.4) * v
      return skin(y, mix(start - 2.4, end + 2.4, u), -9 * ease((v - 0.8) / 0.2))
    })
    g.sheet('ink', 42, 2, (u, v) => skin(sill + mix(-8, 8, v), mix(start - 3, end + 3, u), -11))
    for (const i of [1, 2, 3]) {
      g.sheet('ink', 2, 32, (u, v) => {
        const span = top(seam(i, 0)) - d.sill
        const z = seam(i, (span * v - 52) / (span - 52)) + mix(-11, 11, u)
        return skin(mix(d.sill, top(z), v), z, -11)
      })
    }
  }
  return { press, aperture, first, mid, last }
}
