/** The atmosphere in doubles without any table: integrals with many steps, and light paths followed
 * at random for all orders of scattering. */
export type Vector = readonly [number, number, number]
export const earth = {
  radius: 6.36e6,
  thickness: 1e5,
  rayleigh: [5.802e-6, 1.3558e-5, 3.31e-5],
  rayleighHeight: 8000,
  mie: [3.996e-6, 3.996e-6, 3.996e-6],
  mieAbsorption: [4.44e-7, 4.44e-7, 4.44e-7],
  mieHeight: 1200,
  mieForward: 0.8,
  absorption: [6.5e-7, 1.881e-6, 8.5e-8],
  absorptionHeight: 25000,
  absorptionWidth: 15000,
  ground: [0.3, 0.3, 0.3],
}
const rgb = [0, 1, 2] as const
type Color = [number, number, number]
const color = (make: (c: 0 | 1 | 2) => number): Color => [make(0), make(1), make(2)]

const densities = (h: number) => ({
  rayleigh: Math.exp(-h / earth.rayleighHeight),
  mie: Math.exp(-h / earth.mieHeight),
  layer: Math.max(0, 1 - Math.abs(h - earth.absorptionHeight) / earth.absorptionWidth),
})
const scattering = (h: number) => {
  const { rayleigh, mie } = densities(h)
  return { rayleigh: earth.rayleigh.map((v) => v * rayleigh), mie: earth.mie.map((v) => v * mie) }
}
const extinction = (h: number): Color => {
  const { rayleigh, mie, layer } = densities(h)
  return color(
    (c) =>
      earth.rayleigh[c] * rayleigh +
      (earth.mie[c] + earth.mieAbsorption[c]) * mie +
      earth.absorption[c] * layer,
  )
}
const rayleighPhase = (x: number) => (3 / (16 * Math.PI)) * (1 + x * x)
const miePhase = (x: number) => {
  const g = earth.mieForward
  const k = ((3 / (8 * Math.PI)) * (1 - g * g)) / (2 + g * g)
  return (k * (1 + x * x)) / (1 + g * g - 2 * g * x) ** 1.5
}
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const along = (p: Vector, d: Vector, t: number): Vector => [
  p[0] + d[0] * t,
  p[1] + d[1] * t,
  p[2] + d[2] * t,
]
/** Nearest crossing of a sphere around the centre of the planet ahead of a point. */
const crossing = (p: Vector, d: Vector, r: number): number | null => {
  const b = dot(p, d)
  const root = b * b - dot(p, p) + r * r
  if (root < 0) return null
  const [near, far] = [-b - Math.sqrt(root), -b + Math.sqrt(root)]
  return near > 1e-6 ? near : far > 1e-6 ? far : null
}
const pathOf = (p: Vector, d: Vector) => {
  // A point on the ground must not find the ground below itself.
  const down = dot(p, d) < 0
  const ground = down ? crossing(p, d, earth.radius) : null
  return { ground: ground !== null, length: ground ?? crossing(p, d, earth.radius + earth.thickness)! }
}
const heightOf = (p: Vector) => Math.hypot(...p) - earth.radius

/** Share of light that comes through from the edge of the air, with Simpson's rule. */
export function transmittance(height: number, cosine: number, steps = 4000): Color {
  const p: Vector = [0, earth.radius + height, 0]
  const d: Vector = [Math.sqrt(1 - cosine * cosine), cosine, 0]
  const path = pathOf(p, d)
  if (path.ground) return [0, 0, 0]
  const sum: Color = [0, 0, 0]
  for (let i = 0; i <= steps; i++) {
    // Squared, so that the thick air near the start gets its share of the steps.
    const x = i / steps
    const weight = (i === 0 || i === steps ? 1 : i % 2 ? 4 : 2) * 2 * x
    const here = extinction(Math.max(0, heightOf(along(p, d, path.length * x * x))))
    for (const c of rgb) sum[c] += weight * here[c]
  }
  return color((c) => Math.exp((-sum[c] * path.length) / (3 * steps)))
}
// The sun is asked for at millions of points, so the exact values are kept on a fine grid.
const grid = { heights: 257, cosines: 1025 }
let kept: Float64Array | null = null
function sunAt(height: number, cosine: number): Color {
  const horizon = -Math.sqrt(1 - (earth.radius / (earth.radius + height)) ** 2)
  if (cosine <= horizon || height < 0) return [0, 0, 0]
  const place = (i: number) => (i / (grid.heights - 1)) ** 3 * earth.thickness
  const cosineAt = (h: number, j: number) => {
    const from = -Math.sqrt(1 - (earth.radius / (earth.radius + h)) ** 2)
    return Math.min(1, from + 1e-7 + (1 - from) * (j / (grid.cosines - 1)) ** 3)
  }
  if (!kept) {
    kept = new Float64Array(grid.heights * grid.cosines * 3)
    for (let i = 0; i < grid.heights; i++)
      for (let j = 0; j < grid.cosines; j++)
        kept.set(transmittance(place(i), cosineAt(place(i), j), 200), (i * grid.cosines + j) * 3)
  }
  const y = Math.min(1, height / earth.thickness) ** (1 / 3) * (grid.heights - 1)
  const i = Math.min(grid.heights - 2, Math.floor(y))
  const x = Math.max(0, (cosine - horizon) / (1 - horizon)) ** (1 / 3) * (grid.cosines - 1)
  const j = Math.min(grid.cosines - 2, Math.floor(x))
  const [fy, fx] = [y - i, x - j]
  const at = (a: number, b: number, c: number) => kept![((i + a) * grid.cosines + j + b) * 3 + c]
  return color(
    (c) =>
      (at(0, 0, c) * (1 - fx) + at(0, 1, c) * fx) * (1 - fy) +
      (at(1, 0, c) * (1 - fx) + at(1, 1, c) * fx) * fy,
  )
}

export const sunDirection = (elevation: number): Vector => [Math.cos(elevation), Math.sin(elevation), 0]
/** Direction at an angle from the zenith and around from the sun, rad. */
export const viewDirection = (zenith: number, around: number): Vector => [
  Math.sin(zenith) * Math.cos(around),
  Math.cos(zenith),
  Math.sin(zenith) * Math.sin(around),
]

/** Light of a direction per lux of the sun after exactly one scattering in the air, and without the
 * ground. */
export function onceScattered(height: number, direction: Vector, sun: Vector, steps = 4000): Color {
  const p: Vector = [0, earth.radius + height, 0]
  const path = pathOf(p, direction)
  const cosine = dot(direction, sun)
  const [r, m] = [rayleighPhase(cosine), miePhase(cosine)]
  const sum: Color = [0, 0, 0]
  const depth: Color = [0, 0, 0]
  for (let i = 0; i < steps; i++) {
    const [near, far] = [i / steps, (i + 1) / steps].map((x) => x * x * path.length)
    const q = along(p, direction, (near + far) / 2)
    const h = heightOf(q)
    const here = extinction(h)
    const scattered = scattering(h)
    const light = sunAt(h, dot(q, sun) / Math.hypot(...q))
    for (const c of rgb) {
      const through = Math.exp(-depth[c] - here[c] * (far - near) * 0.5)
      sum[c] += through * light[c] * (scattered.rayleigh[c] * r + scattered.mie[c] * m) * (far - near)
      depth[c] += here[c] * (far - near)
    }
  }
  return sum
}

/** Random numbers that are the same in every run (mulberry32). */
export function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const turned = (axis: Vector, cosine: number, turn: number): Vector => {
  const s = Math.sqrt(Math.max(0, 1 - cosine * cosine))
  const helper: Vector = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]
  const a: Vector = [
    axis[1] * helper[2] - axis[2] * helper[1],
    axis[2] * helper[0] - axis[0] * helper[2],
    axis[0] * helper[1] - axis[1] * helper[0],
  ]
  const n = Math.hypot(...a)
  const [ax, ay, az] = [a[0] / n, a[1] / n, a[2] / n]
  const b: Vector = [
    axis[1] * az - axis[2] * ay,
    axis[2] * ax - axis[0] * az,
    axis[0] * ay - axis[1] * ax,
  ]
  const [x, y] = [s * Math.cos(turn), s * Math.sin(turn)]
  return [
    axis[0] * cosine + ax * x + b[0] * y,
    axis[1] * cosine + ay * x + b[1] * y,
    axis[2] * cosine + az * x + b[2] * y,
  ]
}
/** Light of a direction per lux of the sun over all orders of scattering and the ground, from paths
 * that carry one colour each. */
export function allScattered(
  height: number,
  direction: Vector,
  sun: Vector,
  paths: number,
  seed = 1,
): Color {
  const next = random(seed)
  return color((c) => {
    let sum = 0
    // Upper bound of the extinction along a path, for delta tracking.
    const bound = (h: number) => extinction(Math.max(0, h))[c]
    for (let k = 0; k < paths; k++) {
      let p: Vector = [0, earth.radius + height, 0]
      let d = direction
      let weight = 1
      for (let order = 0; order < 60; order++) {
        const path = pathOf(p, d)
        // The air is thickest at the lowest point of the way.
        const b = -dot(p, d)
        const lowest = b > 0 ? along(p, d, Math.min(b, path.length)) : p
        const most = Math.max(bound(heightOf(lowest)), earth.absorption[c]) * 1.0001 + 1e-9
        let t = 0
        for (;;) {
          t -= Math.log(1 - next()) / most
          if (t >= path.length) break
          if (next() * most < extinction(Math.max(0, heightOf(along(p, d, t))))[c]) break
        }
        if (t >= path.length) {
          if (!path.ground) break
          p = along(p, d, path.length)
          const up = p.map((v) => v / Math.hypot(...p)) as unknown as Vector
          const cosine = dot(up, sun)
          weight *= earth.ground[c]
          if (cosine > 0) sum += (weight * sunAt(0, cosine)[c] * cosine) / Math.PI
          d = turned(up, Math.sqrt(next()), 2 * Math.PI * next())
          p = along(p, up, 1e-3)
          continue
        }
        p = along(p, d, t)
        const h = Math.max(0, heightOf(p))
        const { rayleigh, mie } = scattering(h)
        const all = rayleigh[c] + mie[c]
        weight *= all / extinction(h)[c]
        const cosine = dot(d, sun)
        const share = rayleigh[c] / all
        sum +=
          weight *
          sunAt(h, dot(p, sun) / Math.hypot(...p))[c] *
          (share * rayleighPhase(cosine) + (1 - share) * miePhase(cosine))
        if (weight < 0.05) {
          if (next() > 0.5) break
          weight *= 2
        }
        // Rejection from an even sphere is slow for dust, so its lobe is drawn as Henyey-Greenstein.
        if (next() < share) {
          let x: number
          do x = 2 * next() - 1
          while (next() * 2 > 1 + x * x)
          d = turned(d, x, 2 * Math.PI * next())
        } else {
          const g = earth.mieForward
          const q = (1 - g * g) / (1 - g + 2 * g * next())
          const x = (1 + g * g - q * q) / (2 * g)
          const drawn = (1 - g * g) / (4 * Math.PI * (1 + g * g - 2 * g * x) ** 1.5)
          weight *= miePhase(x) / drawn
          d = turned(d, x, 2 * Math.PI * next())
        }
      }
    }
    return sum / paths
  })
}
