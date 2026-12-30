import { aloe, growTree, trees, understory } from './grove.js'
// Metres, Y up. Adjacent copies share every height and trail sample along
// their edges. Reposition entire patches, never individual tree vertices.
export const tau = 2 * Math.PI
const { sin, cos, abs, hypot, max, min, floor } = Math
export const tile = 80,
  patch = 10
const k = tau / tile
export const clamp = (x) => min(1, max(0, x))
export const mix = (a, b, t) => a + (b - a) * t
export function smooth(t) {
  t = clamp(t)
  return t * t * (3 - 2 * t)
}
export function seed(n) {
  return () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296
}
export function height(x, z) {
  const a = x * k,
    b = z * k
  return (
    0.63 *
    (1.35 * sin(2 * a + sin(b)) * cos(3 * b) +
      0.42 * sin(5 * a + 3 * b) +
      0.45 * cos(4 * b - 2 * a) -
      0.45) *
    smooth((2 - cos(a) - cos(b)) * 12)
  )
}
function path(x, z) {
  return (abs(sin(k * 0.5 * (x - 6 * sin(z * 2 * k) - 2 * sin(z * 4 * k)))) * 2) / k
}
function tint(c, v = 1) {
  return [((c >> 16) * v) / 255, (((c >> 8) & 255) * v) / 255, ((c & 255) * v) / 255]
}
function unit(x, y, z) {
  const d = hypot(x, y, z) || 1
  return [x / d, y / d, z / d]
}
function cross([a, b, c], [d, e, f]) {
  return unit(b * f - c * e, c * d - a * f, a * e - b * d)
}
function difference(p, q) {
  return p.map((v, i) => v - q[i])
}
function brush(random) {
  const data = [],
    shoots = []
  function vertex(p, n, col, material = 0, flex = 0) {
    data.push(...p, ...n, ...col, material, flex, 0)
  }
  function face(a, b, c, rgb, v = 1) {
    const n = cross(difference(b, a), difference(c, a)),
      color = tint(rgb, v)
    for (const p of [a, b, c]) vertex(p, n, color)
  }
  // Irregular rings form flat-topped sandstone outcrops, foliage and stones.
  function mass(
    x,
    y,
    z,
    w,
    h,
    d,
    rgb,
    rings = [
      [-1, 0.36],
      [-0.38, 0.97],
      [0.43, 0.92],
      [1, 0.39],
    ],
    sides = 7,
  ) {
    let prev
    const phase = random()
    const radii = Array.from({ length: sides }, () => 0.83 + 0.32 * random())
    for (const [a, r, paint = rgb] of [...rings, [rings.at(-1)[0] + 0.04, 0]]) {
      const row = radii.map((radius, i) => {
        const t = phase + (i * tau) / sides
        return [
          x + cos(t) * w * r * radius,
          y + (a + (random() - 0.5) * r * 0.21) * h,
          z + sin(t) * d * r * radius,
        ]
      })
      if (prev)
        for (let i = 0; i < sides; i++) {
          const j = (i + 1) % sides,
            v = 0.93 + random() * 0.12
          face(prev[i], row[i], prev[j], paint, v)
          if (r) face(prev[j], row[i], row[j], paint, v)
        }
      prev = row
    }
  }
  // Positions store the branch or root, normal stores card dimensions and phase.
  function clump(x, y, z, w, h, rgb, type, light = 1) {
    const color = tint(rgb, light),
      phase = random() * tau
    const base = type >= 3 ? field(x, z)[2] : color
    for (const i of [0, 1, 2, 2, 1, 3])
      data.push(x, y, z, w, h, phase, ...(i >= 2 ? base : color), -type, i % 2, i >> 1)
  }
  function tuft(x, z, size, rgb, flower = false) {
    clump(
      x,
      height(x, z) - 0.049,
      z,
      size * (1.63 + random() * 0.72),
      size * 1.37,
      rgb,
      flower ? 4 : 3,
      0.88 + random() * 0.29,
    )
  }
  return { data, shoots, vertex, tuft, clump, mass }
}
function field(x, z) {
  const y = height(x, z),
    s = path(x, z)
  const gold =
    0.53 +
    0.26 * sin(x * 0.51 + z * 0.22) +
    0.22 * sin(z * 1.13 - x * 0.47) +
    0.14 * cos(2.5 * x + z * 1.93)
  const trail = smooth((1.37 + 0.25 * cos(k * z * 7) - s) * 1.86)
  const light = 1 + 0.06 * cos(x * 4 - z * 3) + 0.07 * sin(z * 3 + x * 2)
  const top = tint(0x659036),
    straw = tint(0xc6b34c),
    dirt = tint(0xe6b373)
  return [
    [x, y, z],
    unit(height(x - 0.06, z) - height(x + 0.06, z), 0.12, height(x, z - 0.06) - height(x, z + 0.06)),
    top.map((v, i) => mix(mix(v, straw[i], gold), dirt[i], trail) * light),
  ]
}
// Position a few landmarks along the starting bend. Elsewhere, sheltered
// low ground grows marula and palms, drier rises grow acacia and baobab.
function plantGrove() {
  const layout = [
    [-6.4, -7.7, 0.92, 'acacia'],
    [7.9, -10.6, 1.07, 'baobab'],
    [4.6, -14.4, 0.85, 'palm'],
    [5.71, -14.05, 0.64, 'palm'],
    [-10.8, -16, 0.92, 'marula'],
    [-8, 4, 0.89, 'baobab'],
    [8, 3, 0.84, 'marula'],
    [10, 7, 1.29, 'palm'],
    [-6.4, 12, 1.32, 'acacia'],
  ]
  const r = seed(6438)
  for (let i = 0; i < 110; i++) {
    const x = (r() - 0.5) * (tile - 3),
      z = (r() - 0.5) * (tile - 3)
    if (hypot(x, z) < 15 || path(x, z) < 2.38 || (Math.abs(x) < 5 && z < 0 && z > -28)) continue
    if (layout.some(([u, v]) => hypot(u - x, v - z) < 5.9)) continue
    const type =
      height(x, z) < -0.3 ? (r() < 0.54 ? 'marula' : 'palm') : r() < 0.72 ? 'acacia' : 'baobab'
    layout.push([x, z, 0.77 + r() * 0.62, type])
    if (type === 'palm') layout.push([x + 1.26, z - 0.76, 0.63 + r() * 0.31, type])
  }
  return layout
}
export const grove = plantGrove()
export const wrapped = (d) => d - tile * Math.round(d / tile)
function shadeSampler(X, Z) {
  const local = []
  for (const [x, z, size, type] of grove) {
    const dx = wrapped(x - X - patch / 2),
      dz = wrapped(z - Z - patch / 2)
    const radius = size * (trees[type].spread + 1.1)
    if (abs(dx) < patch / 2 + radius && abs(dz) < patch / 2 + radius)
      local.push([X + patch / 2 + dx, Z + patch / 2 + dz, radius * radius])
  }
  return (x, z) => {
    let strength = 0
    for (const [u, v, sq] of local) strength = max(strength, 1 - ((u - x) ** 2 + (v - z) ** 2) / sq)
    return smooth(strength)
  }
}
// Packed root, width/height/azimuth and tip colour. The card and near
// blades both read the same roots. One jittered sample per small cell
// gives coverage even when the view looks almost straight down.
export const grassGrid = 67
export function groundCover(X, Z, grid = grassGrid) {
  const r = seed(16381 + X * 8329 + Z * 7873)
  const roots = new Float32Array(grid * grid * 9)
  const cell = patch / grid,
    canopy = shadeSampler(X, Z)
  let i = 0
  for (let j = 0; j < grid; j++)
    for (let k = 0; k < grid; k++) {
      const x = X + (k + 0.1 + r() * 0.8) * cell,
        z = Z + (j + 0.1 + r() * 0.8) * cell
      const edge = path(x, z) - 0.84 - 0.16 * cos(z * 0.55)
      if (edge < -0.09 + r() * 0.35) continue
      const wet =
        0.48 +
        0.21 * sin(x * 0.8 + z * 0.52) +
        0.15 * cos(z * 1.4 - x * 0.27) +
        0.09 * sin(4 * x + 1.7 * z)
      const shade = canopy(x, z)
      const green = clamp(wet + (r() - 0.5) * 0.3 + shade * 0.29 - height(x, z) * 0.19)
      const size = (0.24 + 0.2 * r()) * (0.82 + 0.33 * green) * (0.31 + 0.69 * smooth(edge / 0.61))
      const light = (0.89 + r() * 0.22) * (1 - 0.15 * shade)
      roots[i++] = x
      roots[i++] = height(x, z) - 0.026
      roots[i++] = z
      roots[i++] = size * (1.18 + r() * 0.54)
      roots[i++] = size
      roots[i++] = tau * r()
      roots[i++] = mix(0.96, 0.38, green) * light
      roots[i++] = mix(0.78, 0.7, green) * light
      roots[i++] = mix(0.255, 0.17, green) * light
    }
  return roots.subarray(0, i)
}
export function grassland(X, Z) {
  const random = seed((X + 927) * 331 + Z * 3229),
    b = brush(random)
  const canopy = shadeSampler(X, Z)
  const n = 24
  const rows = Array.from({ length: n + 1 }, (_, j) =>
    Array.from({ length: n + 1 }, (_, i) => field(X + (i * patch) / n, Z + (j * patch) / n)),
  )
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const a = rows[j],
        c = rows[j + 1]
      for (const p of [a[i], c[i], a[i + 1], c[i], c[i + 1], a[i + 1]]) b.vertex(...p)
    }
  // Pebbles stay on the path. Ground cover has an independent random
  // stream so changing its density cannot move rocks, trees or flowers.
  for (let i = 0; i < 180; i++) {
    const x = X + random() * patch,
      z = Z + random() * patch
    if (path(x, z) < 1.03)
      b.mass(
        x,
        height(x, z),
        z,
        0.03 + random() * 0.09,
        0.012,
        0.06,
        0xe2ab6b,
        [
          [-1, 1],
          [1, 0.61],
        ],
        4,
      )
  }
  for (let i = 0; i < 12; i++) {
    const x = X + random() * patch,
      z = Z + random() * patch
    if (path(x, z) < 1.55) continue
    const rgb =
      canopy(x, z) > 0.18
        ? i % 2
          ? 0xc4afff
          : 0xfffce1
        : [0xfffce1, 0xffc12b, 0xff7945, 0xfffcba, 0xbd81ff][i % 5]
    for (let j = 0; j < 3; j++)
      b.tuft(x + random() - 0.5, z + random() - 0.5, 0.32 + random() * 0.17, rgb, true)
  }
  for (let i = 0; i < 9; i++) {
    const x = X + random() * patch,
      z = Z + random() * patch
    if (path(x, z) < 1.93 || hypot(x, z) < 3) continue
    const bush = i < 6,
      size = bush ? 0.22 + random() * 0.49 : 0.15 + random() * 0.4
    for (let j = 0; j < (bush ? 4 : 2); j++) {
      const a = x + random() - 0.5,
        c = z + random() - 0.5,
        r = size * (0.46 + random() * 0.67)
      if (bush)
        b.clump(
          a,
          height(a, c) - r * 0.26,
          c,
          r * 2.46,
          r * 1.86,
          [0x639248, 0x87b532, 0xb8c138, 0x5ca047][j],
          1 + (j % 2),
        )
      else b.mass(a, height(a, c) + r * 0.21, c, r, r * 0.72, r * 0.94, 0xb17d54, undefined, 7)
    }
  }
  for (const [x, z, size, type] of grove) {
    if (x < X || x >= X + patch || z < Z || z >= Z + patch) continue
    growTree(
      b,
      [x, height(x, z) - 0.14, z],
      size,
      type,
      seed(Math.floor((x + 51) * 6371 + (z + 39) * 12923)),
    )
  }
  // Only the first shoots belong to tree branches. Ferns share the mesh.
  const crownFloats = b.shoots.length
  const shrub = seed(173811 + X * 2347 + Z * 151)
  for (let i = 0; i < 5; i++) {
    const x = X + shrub() * patch,
      z = Z + shrub() * patch
    if (path(x, z) < 1.74 || hypot(x, z) < 2.8) continue
    const shade = canopy(x, z)
    if (shade > 0.42 || shrub() < 0.21) continue
    const s = 0.42 + shrub() * 0.33
    aloe(b, [x, height(x, z), z], s, shrub, i % 2 === 0)
    if (i % 2 === 0) aloe(b, [x + 0.5, height(x + 0.5, z), z], s * 0.62, shrub, false)
  }
  for (let i = 0; i < 11; i++) {
    const x = X + shrub() * patch,
      z = Z + shrub() * patch
    if (path(x, z) < 1.57) continue
    const shade = canopy(x, z)
    if (shade < 0.23 && height(x, z) < -0.38) continue
    understory(b, [x, height(x, z) - 0.015, z], shade, 0.43 + shrub() * 0.26, shrub)
  }
  return { geometry: new Float32Array(b.data), shoots: new Float32Array(b.shoots), crownFloats }
}

export function horizon() {
  const r = seed(1735),
    b = brush(r)
  for (let i = 0; i < 58; i++) {
    const a = (tau * i) / 58,
      d = 72 + r() * 22,
      h = 5 + r() * 10
    b.mass(
      cos(a) * d,
      0,
      sin(a) * d,
      16,
      h,
      17,
      0x987899,
      [
        [-1, 1],
        [0.27, 0.87],
        [1, 0.17],
      ],
      6,
    )
  }
  for (let i = 0; i < 26; i++) {
    const a = (tau * (i + 0.31)) / 26,
      d = 44 + r() * 14,
      h = 4 + r() * 6
    const w = 3 + r() * 5
    for (let j = 0; j < 3; j++) {
      b.mass(
        cos(a) * d + j * w * 0.65,
        -2,
        sin(a) * d,
        w,
        h * (1 - j * 0.23),
        w,
        0xc36546,
        [
          [-1, 1.6],
          [0.43, 1],
          [0.55, 0.76, 0xe88850],
          [0.61, 0.74],
          [0.67, 0.73, 0xf1a162],
          [0.93, 0.62],
          [1, 0.64, 0xf9ab63],
        ],
        8,
      )
    }
  }
  return new Float32Array(b.data)
}
