import { latticeRandom } from '../field/noise'
import { statistics as stats } from './shaders/noise'

export type Vec = readonly number[]
export type Jet = { v: number; g: Vec; l: number }
export type Location = { p: Vec; size: Vec; turn: Vec[]; width: number }
export const zero = [0, 0, 0]
export const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const mul = (a: Vec, b: number) => [a[0] * b, a[1] * b, a[2] * b]
export const add = (a: Vec, b: Vec) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const jet = (v: number, g: Vec = zero, l = 0): Jet => ({ v, g, l })
export const sat = (x: number) => Math.min(1, Math.max(0, x))
export const ease = (t: number) => t * t * (3 - 2 * t)
export const mix = (x: number, y: number, t: number) => x + t * (y - x)
const visible = (at: Location, size: number) => 1 - ease(sat((at.width / size - 0.3) / 0.6))
const scale = (at: Location) => at.turn.reduce((s, g) => s + dot(g, g), 0) / 3
const turn = (at: Location, g: Vec) =>
  add(mul(at.turn[0], g[0]), add(mul(at.turn[1], g[1]), mul(at.turn[2], g[2])))
const sum = (a: Vec) => a[0] + a[1] + a[2]
function simplex(p: Vec, seed: number) {
  const skew = sum(p) / 3
  const base = p.map((t) => Math.floor(t + skew))
  const x = p.map((t, i) => t - base[i] + sum(base) / 6)
  const g = x.map((t, i) => Number(t >= x[(i + 1) % 3]))
  const s = g.map((_, i) => 1 - g[(i + 2) % 3])
  const grad = [0, 0, 0]
  let v = 0
  for (let k = 0; k < 4; k++) {
    const d = x.map((_, i) =>
      k === 0 ? 0 : k === 1 ? Math.min(g[i], s[i]) : k === 2 ? Math.max(g[i], s[i]) : 1,
    )
    const a = x.map((t, i) => t - d[i] + k / 6)
    const t = 0.5 - dot(a, a)
    if (t <= 0) continue
    const dir = latticeRandom(base[0] + d[0], base[1] + d[1], base[2] + d[2], seed).map((n) => 2 * n - 1)
    const r = dot(dir, a)
    v += t ** 4 * r
    for (let i = 0; i < 3; i++) grad[i] += dir[i] * t ** 4 - 8 * a[i] * t ** 3 * r
  }
  return jet(v * stats.scale.simplex, mul(grad, stats.scale.simplex))
}
function lattice(p: Vec, seed: number, gradient: boolean) {
  const cell = p.map(Math.floor)
  const f = p.map((x, i) => x - cell[i])
  const s = f.map((t) => t ** 3 * (t * (t * 6 - 15) + 10))
  const ds = f.map((t) => 30 * t * t * (t - 1) ** 2)
  const grad = [0, 0, 0]
  let v = 0
  for (let k = 0; k < 8; k++) {
    const bit = [k & 1, (k >> 1) & 1, k >> 2]
    const w = s.map((t, i) => (bit[i] ? t : 1 - t))
    const all = w[0] * w[1] * w[2]
    const r = latticeRandom(cell[0] + bit[0], cell[1] + bit[1], cell[2] + bit[2], seed).map(
      (t) => 2 * t - 1,
    )
    const a = gradient
      ? dot(
          r,
          f.map((t, i) => t - bit[i]),
        )
      : r[0]
    v += a * all
    for (let i = 0; i < 3; i++)
      grad[i] +=
        (gradient ? r[i] * all : 0) + a * (bit[i] ? 1 : -1) * ds[i] * w[(i + 1) % 3] * w[(i + 2) % 3]
  }
  const k = gradient ? stats.scale.gradient : stats.scale.value
  return jet(v * k, mul(grad, k))
}
export function fractal(at: Location, [basis, form, spacing, octaves, gain, lacunarity, seed]: Vec) {
  let v = 0,
    g: Vec = zero,
    lost = 0,
    weight = 1,
    total = 0
  const slope =
    (([stats.slope.value, stats.slope.gradient, stats.slope.simplex][basis] * 2) / 3) * scale(at)
  for (let i = 0; i < octaves; i++) {
    const shown = visible(at, spacing)
    if (shown > 0) {
      const unit = basis === 2 ? 3 : 1
      const k = at.size.map(
        (n) =>
          (Math.max(1, Math.round(n / (spacing * unit * (basis === 2 ? stats.simplexSpacing : 1)))) *
            unit) /
          n,
      )
      const p = at.p.map((t, j) => t * k[j])
      const sample = basis === 2 ? simplex(p, seed + 101 * i) : lattice(p, seed + 101 * i, basis === 1)
      const value = shown * sample.v
      const soft = form ? Math.sqrt(value * value + 0.0001 + 0.07 * (1 - shown)) : value
      v += weight * soft
      g = add(
        g,
        mul(
          sample.g.map((t, j) => t * k[j]),
          weight * shown * (form ? value / soft : 1),
        ),
      )
    } else if (form) v += weight * 0.2648
    lost += ((weight ** 2 * slope) / spacing ** 2) * (1 - shown ** 2)
    total += form ? weight : weight ** 2
    weight *= gain
    spacing /= lacunarity
  }
  const k = form ? (form === 1 ? -1 : 1) / total : 1 / Math.sqrt(total)
  return jet(v * k + (form === 1 ? 1 : 0), mul(turn(at, g), k), lost * k * k)
}
export type Pattern = {
  id: Vec
  seed: number
  shown: number
  distance?: Jet
  edge?: Jet
  facet?: (r: Vec) => Jet
}
export function cells(at: Location, [spacing, jitter, seed]: Vec): Pattern {
  const shown = visible(at, spacing)
  const p = at.p.map((v, i) => (v * Math.max(1, Math.round(at.size[i] / spacing))) / at.size[i])
  const base = p.map(Math.floor)
  let first = 8,
    next = 8,
    nearest: Vec = zero,
    second: Vec = zero,
    id: Vec = zero
  for (let n = 0; shown > 0 && n < 27; n++) {
    const m = (n + 13) % 27
    const x = base[0] + (m % 3) - 1,
      y = base[1] + (Math.floor(m / 3) % 3) - 1,
      z = base[2] + Math.floor(m / 9) - 1
    const r = latticeRandom(x, y, z, seed)
    const a = p[0] - x - 0.5 - (r[0] - 0.5) * jitter,
      b = p[1] - y - 0.5 - (r[1] - 0.5) * jitter,
      c = p[2] - z - 0.5 - (r[2] - 0.5) * jitter
    const d = Math.max(1e-5, Math.sqrt(a * a + b * b + c * c))
    if (d < first) {
      second = nearest
      next = first
      nearest = [a, b, c]
      first = d
      id = [x, y, z]
    } else if (d < next) {
      next = d
      second = [a, b, c]
    }
  }
  const hidden = ((2 / 3) * (1 - shown * shown) * scale(at)) / spacing ** 2
  const gradient = (g: Vec) => mul(turn(at, g), shown / spacing)
  return {
    shown,
    seed,
    id,
    distance: jet(mix(stats.distance, first, shown), gradient(mul(nearest, 1 / first)), hidden),
    edge: jet(
      mix(stats.edge, 0.5 * (next - first), shown),
      gradient(add(mul(second, 0.5 / next), mul(nearest, -0.5 / first))),
      hidden * stats.edgeSlope,
    ),
    facet: (r) => {
      const tilt = r.map((x) => x - 0.5)
      return jet(0.5 + dot(nearest, tilt) * shown, gradient(tilt), 0.25 * hidden)
    },
  }
}
export function patternValue(p: Pattern, salt: number, facet: boolean) {
  const r = latticeRandom(p.id[0], p.id[1], p.id[2], p.seed + 7919 * (salt + 1))
  return facet ? p.facet!(r) : jet(mix(0.5, r[0], p.shown))
}
export function waves(at: Location, shift: Jet, params: Vec, pixel: number, stripes: boolean) {
  const spacing = params[3]
  const len = Math.sqrt(dot(params, params)) * spacing
  const dir = at.size.map((s, i) => Math.round((params[i] / len) * s) / s)
  const phase = dot(dir, at.p) + shift.v
  const change = add(turn(at, dir), shift.g)
  if (stripes) {
    const line = Math.round(phase)
    return {
      distance: jet((phase - line) * spacing, mul(change, spacing)),
      shown: visible(at, spacing),
      seed: params[4],
      id: [line, 0, 0],
    }
  }
  const shown = 1 - ease(sat((Math.hypot(...change) * pixel - 0.2) / 0.3)),
    a = Math.PI * 2 * phase
  return jet(
    Math.sin(a) * shown,
    mul(change, 2 * Math.PI * Math.cos(a) * shown),
    (1 - shown ** 2) * 0.5 * 39.478418 * dot(change, change),
  )
}
export function tiles(at: Location, [a, b, w, h, shift, seed]: Vec): Pattern {
  const unit = (i: number, n: number) => at.size[i] / Math.max(1, Math.round(at.size[i] / n))
  const u = unit(a, w),
    v = unit(b, h),
    y = at.p[b] / v,
    row = Math.floor(y)
  const offset = (row & 65535) * shift
  const x = at.p[a] / u + (offset - Math.floor(offset)),
    col = Math.floor(x)
  const fx = x - col,
    fy = y - row,
    dx = Math.min(fx, 1 - fx) * u,
    dy = Math.min(fy, 1 - fy) * v
  const shown = visible(at, Math.min(u, v))
  const g = mul(at.turn[dx < dy ? a : b], ((dx < dy ? fx : fy) < 0.5 ? 1 : -1) * shown)
  return {
    id: [col, row, a * 3 + b],
    shown,
    seed,
    edge: jet(mix(0.25 * Math.min(u, v), Math.min(dx, dy), shown), g),
  }
}
