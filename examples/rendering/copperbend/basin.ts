import { distance, fade, field, grid, river, sampleAt, saturate, seed, width } from './terrain'
import { catchment, growingConditions } from './ecology'
import { formation, type Formation } from './succession'
export * from './terrain'
const { side, tile, center } = grid
const last = side - 1
const at = (i: number, j: number) => j * side + i
export interface Patch {
  i: number
  j: number
  x: number
  y: number
  s: number
  radius: number
  /** x, y, s, height and variety packed with the local light sample. */
  trees: Float32Array
}
export type Basin = ReturnType<typeof survey>
export function survey(key = seed, initialForest: Formation = formation) {
  const n = field(key)
  const map = new Uint8Array(side * side * 4)
  const ground = new Float32Array(side * side)
  const substrate = new Float32Array(side * side)
  const beam = new Float32Array(side * side)
  const daylight = field(key + 1019)
  const coords = Float32Array.from({ length: side }, (_, i) => distance(i))
  // A river-cut valley, two spurs, then a chain of glaciated ridges.
  for (let j = 0; j < side; j++) {
    const s = coords[j] + center
    const channel = river(s),
      halfWidth = width(s)
    const drain = 1 - fade(3650, 4900, s)
    for (let i = 0; i < side; i++) {
      const k = at(i, j),
        x = coords[i]
      const bend = n(x * 0.009, s * 0.009) * 9 + n(x * 0.04, s * 0.04) * 3.4
      const bank = Math.abs(x - channel) - halfWidth + bend
      const creek = bank * drain + (1 - drain) * (s - 3650)
      const broad = n(x * 0.00063 + 11, s * 0.00063)
      const dry = n(s * 0.0028, x * 0.0028)
      const stone = n(x * 0.013 - 2, s * 0.013)
      const heath = n(x * 0.031, s * 0.031 + 13)
      const fine = n(x * 0.088, s * 0.088)
      const spur =
        258 * Math.exp(-(((x + 520) / 550) ** 2 + ((s + 775) / 430) ** 2)) +
        162 * Math.exp(-(((x - 1110) / 670) ** 2 + ((s - 935) / 460) ** 2)) +
        121 * Math.exp(-(((x + 1000) / 520) ** 2 + ((s - 1850) / 600) ** 2))
      const alpine = Math.max(Math.abs(x) * 0.89 - 1280, (s - 3180) * 0.8, -s - 1570)
      const steep = fade(-780, 4750, alpine)
      let ridges = 0,
        peak = 0
      if (steep > 0) {
        let a = (x + 223 * broad + 25 * dry) * 0.00064,
          b = (s + 108 * broad - 52 * dry) * 0.00061
        let amplitude = 1,
          weight = 1
        for (let f = 0; f < 6; f++) {
          const ridge = 1 - Math.abs(n(a, b))
          const height = ridge * ridge * weight
          ridges += height * amplitude
          weight = Math.min(1, height * 2.15 + 0.12)
          amplitude *= 0.474
          const w = 1.71 * a - 1.19 * b
          b = 1.19 * a + 1.71 * b + 9
          a = w + 7
        }
        const front = 8260 + 490 * Math.sin(0.00083 * x)
        const spine = Math.max(0, 1 - Math.abs(s - front) / 3500)
        const teeth = Math.max(
          0,
          1 - Math.abs(x + 750) / 2100,
          0.89 - Math.abs(x - 900) / 1530,
          0.77 - Math.abs(x - 3840) / 2100,
          0.9 - Math.abs(x + 4550) / 2480,
        )
        peak =
          steep *
          (0.31 * Math.min(alpine + 650, 2600) +
            208 * broad +
            384 * ridges +
            spine * (420 + teeth * 1140) -
            318)
      }
      const lift = fade(20, 650, creek)
      const foothills = 97 + 94 * broad + 40 * dry + (11 * stone + 4 * heath + 1.75 * fine) * (1 - steep)
      const floodplain = 2.8 + 6 * dry + 3 * stone + 1.4 * heath + 0.5 * fine
      const h = Math.max(
        -18,
        Math.min(
          4020,
          Math.min(2, creek * 0.21) +
            Math.max(0, Math.min(1, creek / 42)) * Math.max(0, floodplain) +
            lift * Math.max(3, foothills + peak) +
            spur * fade(0, 315, creek) +
            Math.max(0, Math.min(7, (creek + 38) * 0.045)) * Math.max(0, heath - 0.4),
        ),
      )
      const encoded = Math.round((h + 32) * 16)
      ground[k] = encoded / 16 - 32
      map[k * 4] = encoded >>> 8
      map[k * 4 + 1] = encoded & 255
      // Rock, finer alluvium and drainage influence the water reserve.
      substrate[k] = saturate(0.53 + 0.55 * dry - 0.47 * stone + 0.17 * heath + 0.12 * broad)
    }
  }
  // Where the grid stretches into the skyline, the short edge must not
  // reproduce frequencies the long edge can no longer resolve.
  const original = ground.slice()
  for (let j = 1; j < last; j++)
    for (let i = 1; i < last; i++) {
      const x = coords[i + 1] - coords[i - 1],
        s = coords[j + 1] - coords[j - 1]
      const r = Math.min(12, Math.floor(0.51 * Math.max(s / x, x / s)))
      if (!r) continue
      const k = at(i, j),
        step = s > x ? 1 : side
      let y = original[k] * (r + 1)
      for (let t = 1; t <= r; t++) y += (original[k - t * step] + original[k + t * step]) * (r + 1 - t)
      const encoded = Math.round((y / (r + 1) ** 2 + 32) * 16)
      ground[k] = encoded / 16 - 32
      map[k * 4] = encoded >>> 8
      map[k * 4 + 1] = encoded & 255
    }
  function height(x: number, s: number) {
    const u = Math.min(last - 0.001, Math.max(0, sampleAt(x)))
    const v = Math.min(last - 0.001, Math.max(0, sampleAt(s - center)))
    const i = Math.floor(u),
      j = Math.floor(v)
    const du = u - i,
      dv = v - j,
      k = at(i, j)
    // Same diagonal as the indexed patch. Bilinear filtering buries roots on steep slopes.
    return du + dv <= 1
      ? ground[k] * (1 - du - dv) + ground[k + 1] * du + ground[k + side] * dv
      : ground[k + side + 1] * (du + dv - 1) + ground[k + 1] * (1 - dv) + ground[k + side] * (1 - du)
  }
  // Terrain light must be available before the first seed arrives.
  for (let j = 0; j < side; j++) {
    let skyline = -500
    for (let i = 0; i < side; i++) {
      const k = at(i, j)
      if (i) skyline -= 0.445 * (coords[i] - coords[i - 1])
      const u = coords[i],
        v = coords[j] + center
      const veil =
        daylight((u + v * 0.71) * 0.00093, v * 0.00196) + 0.31 * daylight(u * 0.0031, v * 0.0031)
      beam[k] = 0.17 + 0.83 * fade(-0.42, 0.18, veil + 0.36 * fade(700, 1560, ground[k]))
      map[k * 4 + 2] = Math.round(255 * fade(-12, 2.7, ground[k] - skyline) * beam[k])
      skyline = Math.max(skyline, ground[k])
    }
  }
  const patches: Patch[] = []
  for (let j = 0; j < last; j += tile)
    for (let i = 0; i < last; i += tile) {
      let low = Infinity,
        high = -Infinity
      for (let b = j; b <= j + tile; b++)
        for (let a = i; a <= i + tile; a++) {
          const y = ground[at(a, b)]
          low = Math.min(low, y)
          high = Math.max(high, y)
        }
      const x = (coords[i] + coords[i + tile]) / 2,
        s = center + (coords[j] + coords[j + tile]) / 2
      const radius =
        0.5 * Math.hypot(coords[i + tile] - coords[i], coords[j + tile] - coords[j], high - low + 26) +
        15
      patches.push({ i, j, x, y: (low + high + 26) / 2, s, radius, trees: new Float32Array(0) })
    }
  const site = growingConditions(coords, ground, substrate)
  const land = { key, map, height, population: 0, patches }
  return Object.assign(land, { fields: catchment(land, ground, site, coords, beam, initialForest) })
}
