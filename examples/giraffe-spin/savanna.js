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
  const data = []
  function vertex(p, n, col, wind = 0) {
    data.push(...p, ...n, ...col, wind, 0, 0)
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
  function branch(a, b, r, s) {
    const axis = difference(b, a)
    const u = cross(axis, [1, 0, 0]),
      v = cross(axis, u)
    function point(i, p, r) {
      const t = (tau * i) / 6
      return p.map((x, j) => x + r * (u[j] * cos(t) + v[j] * sin(t)))
    }
    for (let i = 0; i < 6; i++) {
      const A = point(i, a, r),
        B = point(i + 1, a, r),
        C = point(i, b, s),
        D = point(i + 1, b, s)
      face(A, B, C, 0x84472c)
      face(C, B, D, 0x895333)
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
  function tree(x, z, size) {
    const y = height(x, z) - 0.15,
      base = [x, y, z]
    const p = (a, b, c) => [x + a * size, y + b * size, z + c * size]
    const elbow = p(0.11, 0.88, 0),
      fork = p(-0.1, 1.58, 0)
    branch(base, elbow, 0.2 * size, 0.129 * size)
    branch(elbow, fork, 0.14 * size, 0.1 * size)
    for (let i = 0; i < 7; i++) {
      const t = i * 2.4 + random() * 0.55
      const dx = cos(t),
        dz = sin(t),
        dist = i === 0 ? 0.2 : 1.1 + random() * 0.71
      const h = i === 0 ? 3.52 : 2.52 + random() * 0.72
      const arm = p(dx * dist * 0.68, h - 0.92, dz * dist * 0.73),
        tip = p(dx * dist, h, dz * dist)
      branch(fork, arm, 0.093 * size, 0.062 * size)
      branch(arm, tip, 0.065 * size, 0.026 * size)
      const color = [0x96bb36, 0x78b542, 0x4c9751, 0xabbe30][Math.floor(random() * 4)]
      for (let j = 0; j < 5; j++) {
        const a = (j * tau) / 5 + random() * 0.45
        const q = p(dx * dist + cos(a) * 0.82, h - 0.09 + random() * 0.32, dz * dist + sin(a) * 0.82)
        const joint = arm.map((v, k) => 0.45 * v + 0.55 * q[k])
        branch(arm, joint, 0.042 * size, 0.026 * size)
        branch(joint, q, 0.027 * size, 0.009 * size)
        clump(q[0], q[1] - 0.66 * size, q[2], size * 2.25, size * 1.26, color, 1 + (j % 2), 0.83)
        clump(
          q[0] + dx * size * 0.18,
          q[1] - 0.27 * size,
          q[2],
          size * 1.75,
          size * 0.96,
          0xb9cf39,
          2 - (j % 2),
          0.92 + random() * 0.21,
        )
      }
      clump(tip[0], tip[1] - 0.6 * size, tip[2], size * 3.3, size * 1.72, color, 1)
    }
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
  return { data, vertex, tuft, tree, clump, mass }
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
  const top = tint(0x8cac40),
    straw = tint(0xdfbf56),
    dirt = tint(0xe6b373)
  return [
    [x, y, z],
    unit(height(x - 0.06, z) - height(x + 0.06, z), 0.12, height(x, z - 0.06) - height(x, z + 0.06)),
    top.map((v, i) => mix(mix(v, straw[i], gold), dirt[i], trail) * light),
  ]
}
export function grassland(X, Z) {
  const random = seed((X + 927) * 331 + Z * 3229),
    b = brush(random)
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
  for (let i = 0; i < 1110; i++) {
    const x = X + random() * patch,
      z = Z + random() * patch,
      s = path(x, z)
    if (s < 0.94 + random() * 0.45) {
      if (random() < 0.17)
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
      continue
    }
    const mix = sin(x * 0.76 + z * 0.42) + cos(z * 1.24 - x * 0.31)
    const colors =
      mix > 0 ? [0xb1bc39, 0xd7c644, 0xeabe44, 0xf7d652] : [0x87ac3e, 0x8db742, 0xb9cb3a, 0xa5c652]
    b.tuft(x, z, (0.105 + 0.216 * random()) * (0.92 + 0.16 * mix), colors[floor(random() * 4)])
  }
  for (let i = 0; i < 12; i++) {
    const x = X + random() * patch,
      z = Z + random() * patch
    if (path(x, z) < 1.55) continue
    const rgb = [0xfffce1, 0xffd034, 0xfff8cd, 0xff7141, 0xc5a0ff][i % 5]
    for (let j = 0; j < 3; j++)
      b.tuft(x + random() - 0.5, z + random() - 0.5, 0.24 + random() * 0.13, rgb, true)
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
  const x = X + random() * patch,
    z = Z + random() * patch
  if (path(x, z) > 3 && hypot(x, z) > 12 && (abs(x) > 4.5 || z > 0 || z < -26) && random() < 0.75)
    b.tree(x, z, 0.78 + random() * 0.94)
  for (const [x, z, size] of [
    [-6.3, -7.2, 0.95],
    [7.8, -10.5, 1.3],
    [4.2, -14, 0.7],
    [-11, -16, 1.3],
    [-8, 4, 0.89],
    [8, 3, 0.84],
  ]) {
    if (x >= X && x < X + patch && z >= Z && z < Z + patch) b.tree(x, z, size)
  }
  return new Float32Array(b.data)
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
