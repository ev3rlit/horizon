/** The generators of the material operators written again for the CPU, from their papers and not
 * from the shader, so that a test can compare the two. Lattice spacing 1, before scaling. */
type V = readonly number[]
export type Jet = Readonly<{ value: number; gradient: V }>

export function hash(x: number, y: number, z: number): V {
  const v = [x, y, z].map((n) => (Math.imul(n, 1664525) + 1013904223) >>> 0)
  const round = () => {
    v[0] = (v[0] + Math.imul(v[1], v[2])) >>> 0
    v[1] = (v[1] + Math.imul(v[2], v[0])) >>> 0
    v[2] = (v[2] + Math.imul(v[0], v[1])) >>> 0
  }
  round()
  for (let i = 0; i < 3; i++) v[i] = (v[i] ^ (v[i] >>> 16)) >>> 0
  round()
  return v
}
const odd = [0x9e3779b9, 0x7f4a7c15, 0x94d049bb]
export const random = (cell: V, seed = 0): V =>
  hash(...(cell.map((n, i) => (n + Math.imul(seed, odd[i])) | 0) as [number, number, number])).map(
    (h) => (h >>> 8) / 2 ** 24,
  )
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => [k & 1, (k >> 1) & 1, k >> 2])
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)

export function valueNoise(p: V, seed = 0): number {
  const base = p.map(Math.floor)
  const f = p.map((v, i) => v - base[i])
  return corners.reduce((sum, c) => {
    const w = c.reduce((all, on, i) => all * (on ? fade(f[i]) : 1 - fade(f[i])), 1)
    return (
      sum +
      w *
        (random(
          base.map((b, i) => b + c[i]),
          seed,
        )[0] *
          2 -
          1)
    )
  }, 0)
}
export function gradientNoise(p: V, seed = 0): number {
  const base = p.map(Math.floor)
  const f = p.map((v, i) => v - base[i])
  return corners.reduce((sum, c) => {
    const w = c.reduce((all, on, i) => all * (on ? fade(f[i]) : 1 - fade(f[i])), 1)
    const g = random(
      base.map((b, i) => b + c[i]),
      seed,
    ).map((r) => r * 2 - 1)
    return (
      sum +
      w *
        dot(
          g,
          f.map((v, i) => v - c[i]),
        )
    )
  }, 0)
}
/** Adds every simplex corner in reach, without finding out which tetrahedron this is. */
export function simplexNoise(p: V, seed = 0): number {
  const s = (p[0] + p[1] + p[2]) / 3
  const base = p.map((v) => Math.floor(v + s))
  let sum = 0
  for (let k = 0; k < 64; k++) {
    const c = [k & 3, (k >> 2) & 3, k >> 4].map((v, i) => base[i] + v - 1)
    const back = (c[0] + c[1] + c[2]) / 6
    const x = p.map((v, i) => v - (c[i] - back))
    const t = 0.5 - dot(x, x)
    if (t > 0)
      sum +=
        t ** 4 *
        dot(
          random(c, seed).map((r) => r * 2 - 1),
          x,
        )
  }
  return sum
}
/** Distance to the nearest point and half the lead over the next, by looking at 125 cells. */
export function cells(p: V, seed = 0, jitter = 1): Readonly<{ distance: number; edge: number }> {
  const base = p.map(Math.floor)
  const all: number[] = []
  for (let k = 0; k < 125; k++) {
    const c = [k % 5, Math.floor(k / 5) % 5, Math.floor(k / 25)].map((v, i) => base[i] + v - 2)
    const r = random(c, seed)
    all.push(Math.hypot(...p.map((v, i) => v - c[i] - 0.5 - (r[i] - 0.5) * jitter)))
  }
  all.sort((a, b) => a - b)
  return { distance: all[0], edge: (all[1] - all[0]) / 2 }
}
/** Gradient by central differences. */
export function gradientOf(f: (p: V) => number, p: V, e = 1e-4): V {
  return [0, 1, 2].map((axis) => {
    const at = (sign: number) => f(p.map((v, i) => (i === axis ? v + sign * e : v)))
    return (at(1) - at(-1)) / (2 * e)
  })
}
