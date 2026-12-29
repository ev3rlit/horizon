import * as T from 'three'

// Box and rounded-box UVs are arranged in three pairs of opposite faces.
// Map the longer dimension of each cut along the same oak fibres before
// placement, so a brace and a vertical post never share a horizontal grain.
export function boardUV(g: T.BufferGeometry, w: number, h: number, d: number, offset: number) {
  const uv = g.attributes.uv
  const faces = [
    [d, h],
    [w, d],
    [w, h],
  ]
  for (let i = 0; i < uv.count; i++) {
    const [a, b] = faces[Math.floor((i * 3) / uv.count)]
    const x = uv.getX(i),
      y = uv.getY(i)
    const u = a >= b ? x * a : y * b
    const v = a >= b ? y * b : (1 - x) * a
    uv.setXY(i, u + offset * 0.397, v + offset * 0.173)
  }
}

// Normalized radius, height and attenuation along a thrown pot's section.
// The last points roll the lip inward and continue below the soil.
const section = [
  [0.62, -0.012, 0.52],
  [0.67, 0.007, 0.68],
  [0.69, 0.025, 0.86],
  [0.69, 0.057, 1],
  [0.68, 0.066, 0.82],
  [0.676, 0.079, 0.75],
  [0.686, 0.086, 0.88],
  [0.78, 0.26, 0.95],
  [0.9, 0.61, 1],
  [0.926, 0.69, 1],
  [0.918, 0.702, 0.77],
  [0.93, 0.714, 1],
  [0.937, 0.728, 1],
  [0.93, 0.738, 0.81],
  [0.942, 0.75, 1],
  [0.96, 0.807, 0.88],
  [0.962, 0.82, 0.72],
  [1.045, 0.827, 0.92],
  [1.059, 0.845, 1.06],
  [1.069, 0.967, 1.04],
  [1.061, 0.987, 1.08],
  [1.035, 1, 1.12],
  [0.934, 1, 1.1],
  [0.917, 0.984, 0.95],
  [0.905, 0.9, 0.66],
  [0.852, 0.71, 0.46],
]
export function pottery(r: number, h: number, extent: number) {
  const profile = section.map(([radius, height]) => new T.Vector2(r * radius, h * height))
  const g = new T.LatheGeometry(profile, 48, Math.PI)
  const { uv } = g.attributes
  const circumference = Math.max(1, Math.round((2 * Math.PI * 0.89 * r) / extent)) * extent
  const color: number[] = []
  let arc = 0
  for (let i = 0; i < uv.count; i++) {
    const j = i % profile.length
    arc = j === 0 ? 0 : arc + profile[j].distanceTo(profile[j - 1])
    uv.setXY(i, uv.getX(i) * circumference, arc)
    const tone = section[j][2]
    color.push(tone, tone, tone)
  }
  return g.setAttribute('color', new T.Float32BufferAttribute(color, 3))
}

// Both the beds and the pots take the same soil map. The mound supplies
// coarse relief and contact shade, retaining the material's small grain.
type Cluster = [x: number, z: number, size: number]
function mound(g: T.BufferGeometry, rx: number, rz: number, round: boolean, roots: Cluster[]) {
  g.rotateX(-Math.PI / 2)
  const { position, uv } = g.attributes
  const color: number[] = []
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      z = position.getZ(i)
    const edge = round ? Math.hypot(x / rx, z / rz) : Math.max(Math.abs(x / rx), Math.abs(z / rz))
    const inside = Math.max(0, 1 - edge)
    const bump =
      0.005 * Math.sin(x * 46 + z * 25) +
      0.003 * Math.sin(79 * z - 53 * x) +
      0.011 * Math.cos(14 * z + 8 * x)
    position.setY(i, inside * 0.013 + bump * Math.min(inside * 5, 1))
    uv.setXY(i, x, -z)
    let shade = 0.6 + 0.4 * Math.min(inside * 5, 1)
    for (const [u, v, size] of roots) {
      const r2 = ((x - u) ** 2 + (z - v) ** 2) / (size * size)
      shade *= 1 - 0.64 * Math.exp(-7 * r2)
    }
    color.push(shade, shade, shade)
  }
  g.computeVertexNormals()
  return g.setAttribute('color', new T.Float32BufferAttribute(color, 3))
}
export function roundSoil(r: number) {
  // A triangle fan at the centre avoids a collapsed first row of quads.
  const n = 48,
    rings = 9,
    xyz = [0, 0, 0],
    indices: number[] = []
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < n; i++) {
      const angle = (i * 2 * Math.PI) / n,
        radius = (r * (j + 1)) / rings
      xyz.push(Math.cos(angle) * radius, Math.sin(angle) * radius, 0)
      const a = 1 + j * n + i,
        b = 1 + j * n + ((i + 1) % n)
      if (!j) indices.push(0, a, b)
      else indices.push(a - n, a, b, a - n, b, b - n)
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  g.setAttribute('uv', new T.BufferAttribute(new Float32Array((1 + rings * n) * 2), 2))
  g.setIndex(indices)
  return mound(g, r, r, true, [[0, 0, r * 0.93]])
}
export function bedSoil(w: number, d: number, roots: Cluster[]) {
  return mound(new T.PlaneGeometry(w, d, 32, 72), w / 2, d / 2, false, roots)
}
