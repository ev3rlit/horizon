/** All coordinates are metres, +s upriver. The camera alone changes handedness. */
export const grid = { side: 1025, tile: 32, pitch: 7.25, center: 1740, rim: 400, bend: 0.84 }
export const seed = 703
export const saturate = (t: number) => Math.max(0, Math.min(1, t))
export function fade(lo: number, hi: number, x: number) {
  const t = saturate((x - lo) / (hi - lo))
  return t * t * (3 - 2 * t)
}
export function random(key: number) {
  return () => {
    key = (key + 0x6d2b79f5) | 0
    let k = Math.imul(key ^ (key >>> 15), key | 1)
    k ^= k + Math.imul(k ^ (k >>> 7), k | 61)
    return ((k ^ (k >>> 14)) >>> 0) / 4294967296
  }
}
export function field(key: number) {
  const next = random(key)
  const values = Float32Array.from({ length: 65536 }, () => next() * 2 - 1)
  return function noise(x: number, y: number, mask = 255) {
    const i = Math.floor(x),
      j = Math.floor(y)
    const u = fade(0, 1, x - i),
      v = fade(0, 1, y - j)
    const l = i & mask,
      r = (i + 1) & mask
    const b = (j & mask) << 8,
      t = ((j + 1) & mask) << 8
    return (
      (values[b + l] * (1 - u) + values[b + r] * u) * (1 - v) +
      (values[t + l] * (1 - u) + values[t + r] * u) * v
    )
  }
}
export function distance(i: number) {
  const t = i - (grid.side - 1) / 2
  return t * grid.pitch + Math.sign(t) * grid.bend * Math.max(0, Math.abs(t) - grid.rim) ** 2
}
export function sampleAt(metres: number) {
  const { pitch, rim, bend } = grid
  const d = Math.abs(metres) - rim * pitch
  const i =
    d <= 0
      ? Math.abs(metres) / pitch
      : rim + (Math.sqrt(pitch * pitch + 4 * bend * d) - pitch) / (2 * bend)
  return (grid.side - 1) / 2 + Math.sign(metres) * i
}
export function river(s: number) {
  return (
    -35 +
    295 * Math.sin(0.00435 * s + 0.48) +
    125 * Math.sin(0.00242 * s - 0.54) +
    29 * Math.sin(0.0098 * s + 0.6)
  )
}
export function width(s: number) {
  return 68 + 23 * Math.cos(s * 0.0043 + 0.6) + 9 * Math.sin(s * 0.018) + 13 * Math.sin(0.002 * s)
}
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
export function survey(key = seed) {
  const n = field(key)
  const roll = random(key + 13)
  const map = new Uint8Array(side * side * 4)
  const ground = new Float32Array(side * side)
  const wood = new Float32Array(side * side)
  const climate = new Float32Array(side * side)
  const light = new Float32Array(side * side)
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
      const canopy =
        0.58 + 0.75 * n(x * 0.0046 + 5, s * 0.0046) + 0.35 * n(x * 0.016, s * 0.016) + 0.23 * heath
      const grove =
        n(x * 0.009 + 51, s * 0.009) * 0.41 +
        0.32 * stone +
        0.19 * heath +
        0.46 * n(x * 0.0025, s * 0.0025)
      climate[k] = grove + 0.64 * (1 - fade(21, 285, creek)) + 0.19 * heath - 0.41 * fade(58, 310, h)
      wood[k] = saturate(0.37 + canopy) * fade(3, 18 + 17 * heath, creek) * (1 - fade(410, 805, h))
      map[k * 4 + 3] = Math.round(saturate(0.53 * wood[k] + 0.38 + grove * 0.13) * 255)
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
  const patches: Patch[] = []
  const tops = new Float32Array(ground)
  let population = 0
  for (let j = 0; j < last; j += tile)
    for (let i = 0; i < last; i += tile) {
      const roots: number[] = []
      let low = Infinity,
        high = -Infinity
      for (let b = j; b <= j + tile; b++)
        for (let a = i; a <= i + tile; a++) {
          const k = at(a, b),
            y = ground[k]
          low = Math.min(low, y)
          high = Math.max(high, y)
          if (a === i + tile || b === j + tile || wood[k] < roll() || y < 1.25) continue
          const pitchX = coords[a + 1] - coords[a],
            pitchS = coords[b + 1] - coords[b]
          if (
            pitchX > 17 ||
            pitchS > 17 ||
            Math.hypot((ground[k + 1] - y) / pitchX, (ground[k + side] - y) / pitchS) > 0.94
          )
            continue
          const x = coords[a] + (0.04 + 0.92 * roll()) * pitchX
          const s = center + coords[b] + (0.04 + 0.92 * roll()) * pitchS
          const root = height(x, s)
          if (root < 1.3) continue
          const gold = climate[k] + 0.48 * roll() > 0.751
          const variation = Math.floor(roll() * 16) + (gold ? 16 : 0)
          const size =
            (gold ? 5 + 14 * roll() : 8 + 17 * roll()) *
            (0.73 + 0.3 * wood[k]) *
            (1 - 0.36 * fade(250, 610, y))
          roots.push(x, root - 0.38, s, size + variation * 32)
          tops[k] = root + size * (gold ? 0.82 : 0.72)
          population++
        }
      const x = (coords[i] + coords[i + tile]) / 2,
        s = (coords[j] + coords[j + tile]) / 2 + center
      const radius =
        0.5 * Math.hypot(coords[i + tile] - coords[i], coords[j + tile] - coords[j], high - low + 26) +
        15
      patches.push({ i, j, x, y: (low + high + 26) * 0.5, s, radius, trees: new Float32Array(roots) })
    }
  // Orthographic light from the upper left. Store terrain visibility separately
  // from crown visibility so a lit treetop can emerge from a shaded slope.
  for (let j = 0; j < side; j++) {
    let skyline = -500,
      terrain = -500
    for (let i = 0; i < side; i++) {
      const k = at(i, j)
      if (i) {
        const drop = 0.445 * (coords[i] - coords[i - 1])
        skyline -= drop
        terrain -= drop
      }
      const u = coords[i],
        v = coords[j] + center
      const veil =
        daylight((u + v * 0.71) * 0.00093, v * 0.00196) + 0.31 * daylight(u * 0.0031, v * 0.0031)
      const beam = 0.17 + 0.83 * fade(-0.42, 0.18, veil + 0.36 * fade(700, 1560, ground[k]))
      light[k] = fade(-7, 5, tops[k] - skyline) * beam
      map[k * 4 + 2] = Math.round(255 * fade(-12, 2.7, ground[k] - terrain) * beam)
      terrain = Math.max(terrain, ground[k])
      skyline = Math.max(skyline, tops[k])
    }
  }
  for (const patch of patches) {
    const roots = patch.trees
    for (let t = 0; t < roots.length; t += 4) {
      const k = at(Math.floor(sampleAt(roots[t])), Math.floor(sampleAt(roots[t + 2] - center)))
      roots[t + 3] += 1024 * Math.round(light[k] * 31)
    }
  }
  return { key, map, height, population, patches }
}
