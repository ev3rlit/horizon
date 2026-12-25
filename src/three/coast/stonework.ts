import * as T from 'three/webgpu'
import { noise } from '../../../packages/engine/src/field-noise'
import { mix, smooth } from '../../../packages/engine/src/time'

type Point = [number, number, number]
type Station = [number, number, number, number, number, number, number]

// Closed cross-sections through a breached headland, from the submerged
// heel to the detached foot. Each station gives the inside and outside
// of the tunnel in elevation, Z centre and half thickness (metres).
const gate: Station[] = [
  [0, -81, -11, -143, -11, -111, 35],
  [0.09, -82, 6, -137, 24, -112, 34],
  [0.18, -80, 16, -129, 54, -115, 35],
  [0.26, -77, 23, -110, 77, -118, 32],
  [0.32, -74, 24, -98, 81, -121, 29],
  [0.39, -71, 27, -88, 65, -122, 24],
  [0.48, -65, 28, -78, 51, -124, 20],
  [0.55, -60, 27, -65, 47, -125, 18],
  [0.62, -56, 23, -56, 49, -127, 17],
  [0.7, -51, 20, -46, 46, -129, 15],
  [0.76, -50, 15, -40, 46, -131, 15],
  [0.82, -49, 12, -35, 36, -132, 15],
  [0.89, -50, 6, -32, 24, -133, 17],
  [1, -54, -14, -25, -14, -133, 21],
]
function mesh(rows: number, cols: number, point: (i: number, theta: number) => Point) {
  const xyz = new Float32Array((rows + 1) * cols * 3)
  const index = new Uint32Array(rows * cols * 6)
  for (let i = 0; i <= rows; i++)
    for (let j = 0; j < cols; j++) {
      const k = i * cols + j,
        right = i * cols + ((j + 1) % cols)
      xyz.set(point(i / rows, (j / cols) * 2 * Math.PI), k * 3)
      if (i < rows) index.set([k, k + cols, right, right, k + cols, right + cols], 6 * k)
    }
  const geometry = new T.BufferGeometry()
  geometry.setIndex(new T.BufferAttribute(index, 1))
  geometry.setAttribute('position', new T.BufferAttribute(xyz, 3))
  geometry.computeVertexNormals()
  geometry.computeBoundingSphere()
  return geometry
}
const squarish = (x: number, p: number) => Math.sign(x) * Math.abs(x) ** p
// Long vertical joints follow the local strike. A weaker family of
// inclined beds interrupts the joint faces at irregular intervals.
function fracture(x: number, y: number, z: number, seed: number) {
  const X = x + y * 0.13,
    Z = z - y * 0.078
  const joint = (s: number) => Math.abs(noise(X * s, Z * s, seed) - 0.5) - 0.23
  const bed = y + x * 0.135 - z * 0.052
  return (
    joint(0.087) * 3.4 +
    joint(0.32) * 1.66 +
    joint(0.68) * 0.63 +
    (noise(X * 0.35 + Z * 0.09, bed * 0.15, seed + 3) - 0.5) * 1.12 +
    (noise(bed * 0.42, Z * 0.13, seed + 4) - 0.5) * 0.64 +
    (noise(x * 0.81 + y * 0.12, bed * 0.95 + z * 0.68, seed + 1) - 0.5) * 0.5
  )
}
export function arch(seed: number) {
  return mesh(244, 164, (u, theta) => {
    let i = 0
    while (i + 2 < gate.length && gate[i + 1][0] < u) i++
    const a = gate[i],
      b = gate[i + 1]
    const get = (k: number) => mix(a[k], b[k], (u - a[0]) / (b[0] - a[0]))
    const outer = 0.5 + 0.5 * squarish(Math.cos(theta), 0.6)
    const x = mix(get(1), get(3), outer)
    const y = mix(get(2), get(4), outer)
    const z = get(5) - squarish(Math.sin(theta), 0.66) * get(6)
    const f = fracture(x, y, z, seed)
    return [
      x + f * 1.37 + (noise(z * 0.1, y * 0.041, seed + 26) - 0.5) * 3.6,
      y + f * 0.82 + (noise(x * 0.078, z * 0.08, seed + 29) - 0.5) * 4.4,
      z + fracture(z, y, x, seed + 8) * 1.7 - f * 0.64,
    ]
  })
}

// The lower shoulders are eroded at water level. Angular sections and
// unequal crest heights keep the seaward stacks distinct in silhouette.
const reefs = [
  // x, z, height, half extents, lateral lean
  [67, -285, 70, 14, 23, -5],
  [82, -292, 39, 11, 17, -6],
  [88, -281, 18, 16, 25, -4],
  [52, -276, 25, 6.4, 8, -1.4],
  [36, -324, 12, 4, 8, 1],
  [42, -335, 6, 5, 7, 2],
  [-26, -182, 24, 6, 9, -2],
  [-17, -172, 7, 7, 11, -2],
  [-30, -143, 11, 9, 12, -2],
  [-119, -80, 71, 27, 26, 3],
  [-78, -49, 41, 18, 21, -4],
  [113, -124, 64, 29, 31, 7],
  [98, -143, 54, 20, 29, 4],
  [88, -126, 31, 15, 21, 3],
  [-101, -442, 72, 22, 23, -5],
  [-74, -453, 34, 11, 17, 3],
  [-205, -794, 106, 45, 47, 18],
  [205, -627, 44, 24, 39, -5],
  [267, -564, 75, 39, 52, 11],
]
export function stacks(seed: number) {
  return reefs.map(([cx, cz, height, rx, rz, lean], index) => {
    const big = height >= 35
    const key = seed + 73 * index
    const edge = 5 + (index % 4)
    const angle = (2 * Math.PI) / edge
    return mesh(big ? 104 : 49, big ? 75 : 39, (t, theta) => {
      const s = t * 1.28 - 0.28
      const y = height * s
      const turn = theta + key * 0.87 + s * 0.06
      const shape = Math.cos(Math.PI / edge) / Math.cos((turn % angle) - angle * 0.5)
      const fall =
        1 -
        0.21 * t -
        0.14 * smooth(0.18, 0.24, s) -
        0.18 * smooth(0.57, 0.74, s) -
        0.16 * smooth(0.73, 0.82, s)
      const tip = Math.sqrt(1 - smooth(0.92, 1, s))
      const facet = noise(5 * Math.sin(theta) + s * 0.32, 5 * Math.cos(theta), key) - 0.5
      const r = shape * (fall + facet * 0.34 + 0.08 * Math.exp(-((y * 0.29) ** 2))) * tip
      const x = cx + Math.cos(theta) * r * rx + s * lean,
        z = cz + Math.sin(theta) * r * rz
      const f = fracture(x, y, z, key) * Math.min(1.65, rx * 0.1)
      const swell = 1 + 5 * (noise(x * 0.11, z * 0.09, key) - 0.5)
      return [x + Math.cos(theta) * f * tip, y + swell * 0.69 + 0.64 * f, z + Math.sin(theta) * f * tip]
    })
  })
}
