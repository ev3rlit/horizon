import { section, single, pair } from './assembly'
import { type Layout } from './parameters'
import { atBelt } from './body'
import { clamp, ease, mix, pi, points, type V } from './forming'

const profile = ['half', 'belt', 'roof', 'rake', 'cowl', 'cabEnd', 'crown'] as const
type Cab = Pick<Layout, (typeof profile)[number]>
export function cabin(d: Cab) {
  const rise = d.roof - d.belt - 62
  const front = (v: number) => d.cowl + v * rise * Math.tan((pi * d.rake) / 180) - 23 * Math.sin(v * pi)
  const rear = (v: number) => d.cabEnd - 87 * v + 9 * Math.sin(v * pi)
  function side(z: number, v: number, offset = 0): V {
    const a = clamp(v),
      foot = atBelt(d, z)
    const x =
      d.half - 63 - 31 * ease((z - rear(a) + 73) / 73) * (1 - a) - 108 * a + 17 * Math.sin(a * pi)
    return [x + offset, mix(foot, d.roof - 62, a), z]
  }
  function screen(u: number, v: number, back: boolean, offset = 0): V {
    const t = u * 2 - 1,
      q = 1 - t * t
    const a = clamp(v),
      z = back ? rear(a) : front(a)
    const [w, h] = side(z, a)
    return [t * w, h + q * (back ? 4 : mix(21, 9, a)), z + q * (back ? 23 : -mix(93, 63, a)) + offset]
  }
  return { front, rear, side, screen }
}
export const windowFrame = section('cab', '앞·중앙·뒤 필러와 도어 유리', profile, pair, (g, d) => {
  const { front, rear, side } = cabin(d)
  const b = d.cowl + (d.cabEnd - d.cowl) * 0.54
  const low = 0.055,
    high = 0.93
  for (const [from, to] of [
    [0, low],
    [high, 1],
  ]) {
    g.sheet('body', 40, 5, (u, v) => {
      const t = mix(from, to, v)
      return side(mix(front(t), rear(t), u), t)
    })
  }
  const curve = (t: number, r: number) =>
    r * (1 - Math.sqrt(Math.max(0, 1 - (1 - clamp((t * 426) / r)) ** 2)))
  const boundary = (idx: number, v: number) => {
    const t = clamp((v - low) / (high - low))
    switch (idx) {
      case 0:
        return front(v)
      case 1:
        return front(v) + 92 + curve(t, 32) + curve(1 - t, 64)
      case 2:
        return b - 48 + 15 * v - curve(t, 15) - curve(1 - t, 31)
      case 3:
        return b + 52 + 15 * v + curve(t, 15) + curve(1 - t, 31)
      case 4:
        return rear(v) - 146 - curve(t, 29) - curve(1 - t, 69)
      default:
        return rear(v)
    }
  }
  for (let i = 0; i < 5; i++) {
    const glass = i === 1 || i === 3
    const point = (u: number, v: number, offset = 0) => {
      const a = mix(low, high, clamp(v))
      return side(mix(boundary(i, a), boundary(i + 1, a), u), a, offset)
    }
    g.sheet(glass ? 'glass' : i === 2 ? 'ink' : 'body', glass ? 18 : 9, 26, (u, v) =>
      point(u, v, glass ? -9 : 0),
    )
    if (glass) {
      for (const edge of [0, 1]) {
        g.sheet('rubber', 3, 26, (u, v) => point(edge, v, -10 * u))
        g.tube(
          'rubber',
          points(28, (v) => point(edge, v)),
          8,
        )
        g.tube(
          'rubber',
          points(24, (u) => point(u, edge)),
          8,
        )
      }
    }
  }
  const base = points(44, (u) => side(mix(front(low) + 85, rear(low) - 123, u), low, 6))
  g.tube('dark', base, 9)
  g.tube(
    'ink',
    points(24, (v) => side(b + 15 * v, v, 1)),
    2.8,
  )
})
export const canopy = section(
  'canopy',
  '루프 패널과 유리 몰딩',
  [...profile, 'sill'],
  single,
  (g, d) => {
    const { screen, rear } = cabin(d)
    const roofPoint = (u: number, v: number): V => {
      const t = u * 2 - 1,
        q = 1 - t * t
      const [x, y, z] = screen(u, 1, false)
      const [, h, k] = screen(u, 1, true)
      const shape = 1 - (1 - q) ** 7
      const crown = (42 + 0.34 * d.crown) * shape + (20 - 0.34 * d.crown) * q
      return [
        x,
        mix(y, h, v) + (crown - (mix(y, h, v) - d.roof + 62)) * ease(v * 5) * ease((1 - v) * 5),
        mix(z, k, v),
      ]
    }
    g.sheet('body', 52, 24, roofPoint)
    for (const back of [false, true]) {
      const offset = back ? 1 : -1
      const point = (u: number, v: number, dz = 0) => screen(u, v, back, dz * offset)
      const trim = back ? 0.069 : 0.047
      g.sheet('glass', 34, 16, (u, v) => point(mix(trim, 1 - trim, u), mix(0.08, 0.916, v), -3), back)
      for (const edge of [0, 1]) {
        g.sheet('body', 6, 20, (u, v) => point(edge === 0 ? trim * u : 1 - trim + trim * u, v), back)
        g.sheet(
          'body',
          42,
          5,
          (u, v) => point(mix(trim, 1 - trim, u), edge === 0 ? v * 0.08 : 0.916 + v * 0.084),
          back,
        )
        g.tube(
          'rubber',
          points(30, (v) => point(edge === 0 ? trim : 1 - trim, mix(0.08, 0.916, v))),
          8,
        )
        g.tube(
          'rubber',
          points(44, (u) => point(mix(trim, 1 - trim, u), edge === 0 ? 0.08 : 0.916)),
          9,
        )
      }
      if (back) {
        g.pad('ink', [0, d.roof - 82, rear(1) + 28], [409, 48, 58], 19, 7)
        g.pad('red', [0, d.roof - 82, rear(1) + 57], [379, 31, 11], 12, 3)
      }
    }
    // Closed rear of the cab, independent of the front wall of the bed.
    g.sheet(
      'body',
      34,
      12,
      (u, v) => {
        const [x, y, z] = screen(u, 0, true)
        return [x, mix(d.sill, y, v), z]
      },
      true,
    )
    for (const s of [-1, 1]) {
      const at = (t: number) => roofPoint(0.5 + s * 0.436, 0.12 + t * 0.76)
      const gutter = points(40, at)
      g.tube('ink', gutter, 6)
      for (const t of [0.04, 0.96]) {
        const [x, y, z] = at(t)
        g.pad('dark', [x, y + 11, z], [51, 46, 143], 16, 13)
      }
      const [x, , a] = at(0.038),
        [, , b] = at(0.962)
      g.pad('dark', [x, d.roof + 17, (a + b) / 2], [42, 30, b - a], 13, 10)
      g.pad('steel', [x + 16 * s, d.roof + 18, (a + b) / 2], [12, 17, b - a - 76], 5, 4)
    }
  },
)
export const interior = section('cabin', '캐빈 실내와 좌석', [...profile, 'sill'], single, (g, d) => {
  const b = d.cowl + (d.cabEnd - d.cowl) * 0.54
  const start = d.cowl + 268,
    end = d.cabEnd - 36
  for (const s of [-1, 1]) {
    const x = s * (d.half * 0.465)
    for (const z of [b - 126, d.cabEnd - 293]) {
      g.pad('leather', [x, d.sill + 309, z - 160], [490, 158, 512], 57, 42)
      g.pad('leather', [x, d.belt - 134, z], [492, 735, 166], 69, 43, [0.155, 0, 0])
      g.pad('leather', [x, d.belt + 277, z + 62], [241, 197, 142], 51, 38, [0.122, 0, 0])
    }
    g.pad(
      'leather',
      [s * (d.half - 112), (d.belt + d.sill) / 2, (start + end) / 2],
      [72, d.belt - d.sill - 15, end - start],
      23,
      12,
    )
  }
  g.pad('instrument', [0, d.belt - 116, d.cowl + 112], [2 * d.half - 169, 192, 485], 46, 25)
})
export const cabinParts = [windowFrame, canopy, interior]
