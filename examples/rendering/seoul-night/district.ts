// Survey coordinates in metres. D is forward distance, measured along -Z.
export type Point = readonly [number, number]
export const lens = { width: 1634, height: 962, focal: 4300, horizon: 100, heightM: 200, pad: 39 }
const pitch = Math.atan((481 - lens.horizon) / lens.focal)
const c = Math.cos(pitch),
  s = Math.sin(pitch)
export const camera = {
  position: [0, lens.heightM, 0] as const,
  rotation: [-Math.sin(pitch / 2), 0, 0, Math.cos(pitch / 2)] as const,
  fov: 2 * Math.atan(481 / lens.focal),
  near: 1,
  aperture: 2,
  shutter: 1 / 60,
  iso: 800,
}
export function project(x: number, y: number, d: number): Point {
  const dy = lens.heightM - y
  const k = lens.focal / (c * d + s * dy)
  return [817 + x * k, 481 + (c * dy - s * d) * k]
}
export function unproject(u: number, v: number, d: number): Point {
  const k = (v - 481) / lens.focal
  const q = d / (c - s * k)
  return [((u - 817) * q) / lens.focal, lens.heightM - (s + c * k) * q]
}
export type Block = {
  id: string
  lot?: string
  x: number
  d: number
  width: number
  depth: number
  height: number
  style: string
  step: number
  bays: number
  lit: number
}
type Survey = [string, number, number, number, number, number, string, number, number, number]
// ID, X, D, width, depth, height, cladding, storey pitch in the lens, bays, occupation.
const lots: Survey[] = [
  ['A1', -322.7, 2220, 55.2, 35, 116.7, 'ribbon', 7.35, 23, 0.39],
  ['A2', -195.4, 2100, 45.9, 34, 97.3, 'ribbon', 8.6, 16, 0.47],
  ['A3', 6.3, 1740, 44.1, 36, 116.9, 'glass', 9.7, 24, 0.27],
  ['A3L', -39.6, 1900, 29.6, 32, 108.9, 'glass', 9.5, 13, 0.45],
  ['A3R', 44.2, 1785, 26.2, 32, 116, 'glass', 8.8, 12, 0.42],
  ['A4', 132.9, 2480, 52.5, 34, 98.3, 'ribs', 7.8, 16, 0.49],
  ['A5', 321, 2490, 76.5, 39, 76.5, 'ribbon', 8.6, 22, 0.43],
  ['B1', -263.2, 1540, 43.4, 40, 119, 'stone', 12.8, 12, 0.12],
  ['B2', -243.8, 1690, 37, 32, 81.9, 'ribbon', 9.8, 15, 0.67],
  ['B3', -144.5, 1570, 34.8, 31, 73.8, 'frame', 10.7, 13, 0.51],
  ['B4', -99.3, 1510, 27.9, 32, 59.1, 'lantern', 13, 11, 0.5],
  ['B5', -19.3, 1450, 32.5, 29, 79.3, 'frame', 12.6, 14, 0.47],
  ['B6', 73.8, 1360, 26.3, 29, 89.1, 'black', 12, 13, 0.18],
  ['B7', 119, 1520, 41.1, 38, 101.6, 'lattice', 11.5, 19, 0.82],
  ['B8', 189.2, 1770, 18.1, 28, 89.5, 'ribbon', 10, 7, 0.53],
  ['B9', 218.5, 1530, 38.9, 34, 91.3, 'black', 11.3, 14, 0.31],
  ['B10', 284.4, 1650, 36.5, 38, 82.4, 'black', 11.9, 16, 0.32],
  ['B11', 281.8, 2290, 27.8, 28, 43.2, 'glass', 8.7, 11, 0.25],
  ['C1', -135.4, 1070, 61.4, 40, 68.2, 'ivory', 13.8, 34, 0.22],
  ['C2', -67, 1060, 29.6, 33, 55.9, 'fins', 15.3, 15, 0.16],
  ['C3', -50.8, 1270, 16.6, 22, 53.5, 'blank', 12, 9, 0.11],
  ['C4', 8.3, 1035, 29.7, 31, 37.3, 'tile', 14.6, 14, 0.19],
  ['C5', 61.1, 1100, 21.1, 32, 63, 'tower', 11.9, 7, 0.16],
  ['C6', 135.9, 1075, 35.3, 33, 51.6, 'hotel', 10.5, 11, 0.21],
  ['C7', 184.6, 1060, 19.9, 18, 24.5, 'ivory', 15, 7, 0.22],
  ['C8', 109.5, 1170, 36.2, 31, 39.9, 'black', 14.6, 16, 0.28],
  ['F1', -166.8, 920, 24.6, 29, 59.3, 'stone', 21, 7, 0.36],
  ['F2', -23.7, 944, 26.6, 24, 45.8, 'black', 16.4, 12, 0.11],
  ['F3', 30.1, 980, 14.3, 21, 53.6, 'ruby', 15, 5, 0.11],
  ['F4', 82.2, 937, 37.5, 26, 38.2, 'glass', 19, 12, 0.16],
  ['F5', 119.1, 909, 22.9, 27, 35.9, 'tile', 18, 11, 0.11],
]
export const district: Block[] = lots.map(
  ([id, x, d, width, depth, height, style, step, bays, lit]) => ({
    id,
    x,
    d,
    width,
    depth,
    height,
    style,
    step,
    bays,
    lit,
  }),
)

// From the near intersection behind C6, over the bend into the far block.
export const avenue: Point[] = [
  [148, 1390],
  [172.5, 1530],
  [186.1, 1611.5],
  [204, 1702],
  [226.8, 1826.4],
  [243.4, 1938.8],
  [255.5, 2091.2],
  [276.6, 2239.4],
  [278, 2255],
]
export const distances = [0]
for (let i = 1; i < avenue.length; i++) {
  const [x, d] = avenue[i],
    prev = avenue[i - 1]
  distances.push(distances[i - 1] + Math.hypot(x - prev[0], d - prev[1]))
}
export const lengthM = distances.at(-1)!
export function lane(at: number, offset: number, height = 0): Point {
  const m = Math.max(0, Math.min(lengthM, at))
  const j = Math.max(
    1,
    distances.findIndex((n) => n >= m),
  )
  const a = avenue[j - 1],
    b = avenue[j]
  const t = (m - distances[j - 1]) / (distances[j] - distances[j - 1])
  return project(a[0] + (b[0] - a[0]) * t + offset, height, a[1] + (b[1] - a[1]) * t)
}
export function random(seed: number) {
  let x = seed >>> 0
  return () => {
    x = (Math.imul(1664525, x) + 1013904223) >>> 0
    return x / 4294967296
  }
}
export function key(name: string) {
  return [...name].reduce((n, v) => Math.imul(n ^ v.charCodeAt(0), 16777619), 2166136261) >>> 0
}
