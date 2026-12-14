import { channels, flowTree } from './drainage.js'
import { readElevation, type ElevationGrid } from './elevation.js'
import { mix, smooth } from './time.js'
import type { World } from './world.js'
import type { Sample } from './detail.js'

type Hash = (x: number, z: number, seed: number) => number
export type Survey = ElevationGrid & { sample?: Sample }

// Sample the *same* divide, slopes and tributaries through two successive
// shears. Knot spacing and amplitude are in metres. Each shear only sees
// the transverse coordinate, apart from a 4 km fade at the outer border.
// |shift| <= 444 m, max axial derivative of the fade = 1.5/4000.
// Each of the two Jacobian determinants thus stays above 0.83. A changed
// seed can move a saddle, but cannot fold the source back across itself.
function shift(seed: number, axis: number, hash: Hash) {
  const band = (t: number, span: number, amount: number, key: number) => {
    const i = Math.floor(t / span)
    return (
      (mix(hash(i, key + axis, seed), hash(i + 1, key + axis, seed), smooth(0, 1, t / span - i)) - 0.5) *
      amount
    )
  }
  return (t: number) =>
    band(t, 6200, 680, 1007) + band(t, 1810, 158, 1009) + band(t, 530, 39, 1011) + band(t, 157, 10, 1013)
}
const edge = (x: number) => smooth(0, 4000, 16000 - Math.abs(x))
export function surveyMapping(seed: number, strength: number, hash: Hash) {
  const east = shift(seed, 0, hash),
    south = shift(seed, 1, hash)
  return (x: number, z: number) => {
    const u = x + strength * edge(x) * edge(z) * east(z)
    const v = z + strength * edge(z) * edge(u) * south(u)
    return [u, v] as const
  }
}

// Binomial downsampling. Preserve the location of the first and last
// sample rather than treating DEM vertices as pixel corners.
function reduce(h: Float32Array, n: number) {
  const side = (n + 1) / 2
  const heights = new Float32Array(side * side)
  for (let j = 0; j < side; j++)
    for (let i = 0; i < side; i++) {
      const x = i * 2,
        z = j * 2
      const row = (v: number) => {
        const k = v * n + x
        return h[k - (x > 0 ? 1 : 0)] + 2 * h[k] + h[k + (x < n - 1 ? 1 : 0)]
      }
      heights[j * side + i] = (row(Math.max(0, z - 1)) + 2 * row(z) + row(Math.min(n - 1, z + 1))) / 16
    }
  return { side, heights }
}

// The analysis grid serves slope-based tessellation, skyline, wind,
// drainage and sediment transport. It is constructed only when required.
// The fine source remains available to vertices and point inspections.
// Never mutate a decoded source when another seed uses the same survey.
export function prepareSurvey(world: World, base: ElevationGrid, hash: Hash): Survey {
  const site = world.terrain.elevation!
  const layer = site.piedmont
  if (!layer) return base
  const { inset, deformation } = layer
  const detail = base.detail
  if (inset && !detail) throw new Error('건조 산지의 정밀 표고 자료가 필요합니다.')
  const limit = site.incision ?? 0
  if (!inset && !deformation && !limit) return base
  const map = deformation ? surveyMapping(world.seed, deformation, hash) : undefined
  const gain = site.ridgeDetail ?? 1
  const scale = inset ? 32000 / inset.span : 1
  const pitch = inset && detail ? inset.span / (detail.side - 1) : 1
  const fade = inset ? Math.min(480, inset.span * 0.12) : 0
  // Mip levels only exist for nested, vertex-centred surveys.
  const mips = detail ? [detail] : []
  const level = (k: number) => {
    while (mips.length <= k) {
      const prior = mips[mips.length - 1]
      if (prior.side < 5 || prior.side % 2 === 0) return prior
      mips.push(reduce(prior.heights, prior.side))
    }
    return mips[k]
  }
  const source: Sample = (x, z, spacing) => {
    const uv = map?.(x, z)
    const u = uv ? uv[0] : x,
      v = uv ? uv[1] : z
    const region = readElevation(base, u, v)
    if (!inset || !detail || !gain || spacing >= 70) return region
    const a = u - inset.center[0],
      b = v - inset.center[1]
    const taper =
      smooth(0, fade, inset.span * 0.5 - Math.abs(a)) * smooth(0, fade, inset.span * 0.5 - Math.abs(b))
    if (!taper) return region
    const lod = Math.min(3, Math.max(0, Math.log2(Math.max(1, spacing / pitch))))
    const k = Math.floor(lod)
    const tap = (i: number) => readElevation(level(i), a * scale, b * scale)
    const high = k === lod ? tap(k) : mix(tap(k), tap(k + 1), lod - k)
    return mix(region, high + inset.offset, taper * gain * (1 - smooth(24, 70, spacing)))
  }
  const { id, side } = base
  const interval = 32000 / (side - 1)
  let grid: Float32Array | undefined, area: Float32Array | undefined, delta: Float32Array | undefined
  function heights() {
    if (grid) return grid
    grid = new Float32Array(side * side)
    for (let j = 0; j < side; j++)
      for (let i = 0; i < side; i++)
        grid[j * side + i] = source(i * interval - 16000, j * interval - 16000, interval * 0.55)
    if (limit) {
      delta = evolveRelief(grid, side, world, hash)
      for (let i = 0; i < grid.length; i++) grid[i] += delta[i]
    }
    return grid
  }
  const sample: Sample = limit
    ? (x, z, spacing) => {
        heights()
        return source(x, z, spacing) + readElevation(base, x, z, delta!)
      }
    : source
  return {
    id,
    side,
    sample,
    get heights() {
      return heights()
    },
    get channels() {
      return (area ??= channels(side, heights()))
    },
  }
}

// Store a slope at each *cell centre*. Four taps give a symmetric normal
// from the same corners on either triangle diagonal. The signed departure
// from the surrounding rim distinguishes gullies and convex shoulders.
// Neither colour nor sunlight is baked into this map.
export function slopeTexture(h: Float32Array, n: number, pitch: number) {
  const side = n - 1
  const texels = new Uint8Array(side * side * 4)
  const encode = (x: number) => Math.max(0, Math.min(255, 128 + Math.round(127 * x)))
  const r = Math.min(3, Math.floor((side - 1) / 2))
  for (let j = 0; j < side; j++)
    for (let i = 0; i < side; i++) {
      const k = j * n + i,
        p = (j * side + i) * 4
      const a = h[k],
        b = h[k + 1],
        c = h[k + n],
        d = h[k + n + 1]
      const x = a + c - b - d,
        z = a + b - c - d,
        y = 2 * pitch
      const inv = 1 / Math.sqrt(x * x + y * y + z * z)
      texels[p] = encode(x * inv)
      texels[p + 1] = encode(z * inv)
      // Contrast between neighbouring cross sections at two radii.
      const v = Math.min(j, side - 1 - j, r) * n,
        u = Math.min(i, side - 1 - i, r)
      const lap =
        h[k - u] +
        h[k + 1 + u] +
        h[k + n - u] +
        h[k + n + 1 + u] +
        h[k - v] +
        h[k + 1 - v] +
        h[k + n + v] +
        h[k + n + 1 + v] -
        2 * (a + b + c + d)
      texels[p + 2] = encode(lap / (4 * pitch))
      texels[p + 3] = Math.min(255, Math.round((Math.abs(a - b - c + d) * 280) / pitch))
    }
  // Store the matching receiver height at the centre of each cell. The two
  // components are interpolated separately and unpacked *after* filtering,
  // so the horizon pass needs no optional float filtering extensions.
  let low = Infinity,
    high = -Infinity
  for (const value of h) {
    low = Math.min(low, value)
    high = Math.max(high, value)
  }
  const heightRange = high - low
  const unit = heightRange ? 65535 / (4 * heightRange) : 0
  const levels = new Uint8Array(side * side * 2)
  for (let j = 0, t = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      const k = j * n + i
      const v = Math.round((h[k] + h[k + 1] + h[k + n] + h[k + n + 1] - 4 * low) * unit)
      levels[t++] = v >>> 8
      levels[t++] = v & 255
    }
  }
  return { texels, side, levels, heightRange, pitch }
}

export function reliefDetail(world: World, source: ElevationGrid, vertices: Float32Array, hash: Hash) {
  const site = world.terrain.elevation!,
    layer = site.piedmont!,
    inset = layer.inset
  if (!inset || !source.detail) return
  const { side, heights } = source.detail
  const texture = slopeTexture(heights, side, inset.span / (side - 1))
  const uv = new Float32Array((2 * vertices.length) / 3)
  const map = surveyMapping(world.seed, layer.deformation, hash)
  for (let i = 0; i < vertices.length / 3; i++) {
    const [x, z] = map(vertices[3 * i], vertices[3 * i + 2])
    uv[2 * i] = 0.5 + (x - inset.center[0]) / inset.span
    uv[2 * i + 1] = 0.5 + (z - inset.center[1]) / inset.span
  }
  return { ...texture, uv, gain: Math.min(1, site.ridgeDetail ?? 1), scale: world.terrain.relief / 1600 }
}

// A short, bounded landscape evolution step. The empirical survey supplies
// the initial upland envelope. Randomness controls broad uplift and rock
// resistance, never a periodic cut into each face. Incision uses the n=1,
// m=1/2 implicit stream-power update (Cordonnier et al. 2016, sections 3–4).
// Time is an authoring control, not a calibration to years or discharge.
function evolveRelief(initial: Float32Array, side: number, world: World, hash: Hash) {
  const site = world.terrain.elevation!
  const step = 32000 / (side - 1)
  const scale = world.terrain.relief / 1600
  const limit = site.incision! * Math.min(1, scale)
  const size = initial.length
  const start = new Float32Array(size),
    rise = new Float32Array(size),
    rate = new Float32Array(size)
  const zone = (x: number, z: number, salt: number) => {
    const i = Math.floor(x),
      j = Math.floor(z),
      u = smooth(0, 1, x - i),
      v = smooth(0, 1, z - j)
    const sample = (r: number) =>
      mix(hash(i, r, world.seed + salt), hash(i + 1, r, world.seed + salt), u)
    return mix(sample(j), sample(j + 1), v)
  }
  const phases = 3
  for (let j = 0; j < side; j++)
    for (let i = 0; i < side; i++) {
      const k = j * side + i
      const x = i * step - 16000,
        z = j * step - 16000
      const h = (initial[k] - site.datum - (x * site.grade[0] + z * site.grade[1]) * 0.001) * scale
      start[k] = h
      const edge = smooth(0, 1700, 16000 - Math.max(Math.abs(x), Math.abs(z)))
      const high = smooth(4, 96, h - site.piedmont!.basinLevel) * edge
      if (!high) continue
      const uplift = zone(x / 1910 + z / 2750, z / 2360 - x / 3360, 247)
      const hardness = zone(x / 470 - z / 670, z / 590 + x / 790, 250)
      rise[k] = ((high * limit) / phases) * (0.12 + 0.88 * uplift)
      rate[k] = ((high * limit) / (phases * step)) * (0.14 + 0.48 * (1 - hardness))
    }
  const height = start.slice()
  const next = new Float32Array(size)
  for (let pass = 0; pass < phases; pass++) {
    const { area, down, order } = flowTree(side, height)
    // Solve receivers first and use their updated heights for donors.
    for (let k = size - 1; k >= 0; k--) {
      const i = order[k],
        j = down[i]
      if (j < 0 || !rate[i]) {
        next[i] = height[i]
        continue
      }
      const d = Math.abs(j - i)
      const alpha = rate[i] * Math.sqrt(area[i]) * (d === 1 || d === side ? 1 : Math.SQRT1_2)
      const raised = height[i] + rise[i]
      const cut = (Math.max(0, raised - next[j]) * alpha) / (1 + alpha)
      next[i] = Math.max(start[i] - limit, raised - cut)
    }
    // Filter only the update, not the measured divides. Fixed border and
    // lowland cells do not drain across an invented ocean or tile outlet.
    for (let i = 0; i < size; i++) next[i] -= start[i]
    for (let z = 1; z < side - 1; z++)
      for (let i = z * side + 1; i < (z + 1) * side - 1; i++) {
        if (!rate[i] || down[i] < 0) continue
        const axial = next[i - 1] + next[i + 1] + next[i - side] + next[i + side]
        const diagonal =
          next[i - side - 1] + next[i - side + 1] + next[i + side - 1] + next[i + side + 1]
        height[i] = start[i] + 0.5 * next[i] + axial / 12 + diagonal / 24
      }
  }
  for (let i = 0; i < size; i++) height[i] = (height[i] - start[i]) / scale
  return height
}
