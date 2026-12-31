/** All coordinates are metres, +s upriver. The camera alone changes handedness. */
export const grid = { side: 1025, tile: 32, pitch: 7.25, center: 1740, rim: 400, bend: 0.84 }
export const seed = 703
/** Persistent tree address at fractional grid coordinates. Use the same
 * diagonal for recruitment, water stress and both ground cover masks. */
export function rootAddress(u: number, v: number) {
  const i = Math.floor(u),
    j = Math.floor(v)
  return 2 * (j * grid.side + i) + Number(u - i + (v - j) > 1)
}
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
