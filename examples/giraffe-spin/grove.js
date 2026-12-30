// All plants grow in metres. The seed controls the branching angles,
// the territory of a crown and the fall of each leaflet independently.
const { sin, cos, PI, hypot } = Math
const turn = 2 * PI
const around = ([x, y, z], a, r, h) => [x + cos(a) * r, y + h, z + sin(a) * r]
const lerp = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t)
const plus = (a, b, k) => a.map((v, i) => v + b[i] * k)
const normal = ([x, y, z]) => {
  const length = hypot(x, y, z) || 1
  return [x / length, y / length, z / length]
}
const cross = ([x, y, z], [a, b, c]) => normal([y * c - z * b, z * a - x * c, x * b - y * a])
const color = (rgb, k = 1) => [
  ((rgb >> 16) * k) / 255,
  (((rgb >> 8) & 255) * k) / 255,
  ((rgb & 255) * k) / 255,
]
export const trees = {
  acacia: {
    thickness: 0.14,
    fork: 1.68,
    spread: 2.26,
    rise: 1.28,
    dome: 0.25,
    arms: 7,
    leaf: 0.83,
    bark: 0x754a30,
    shade: 0x417e34,
    light: 0xa8c538,
  },
  baobab: {
    thickness: 0.59,
    fork: 2.92,
    spread: 1.52,
    rise: 1.14,
    dome: 0.97,
    arms: 9,
    leaf: 0.78,
    bark: 0xae7961,
    shade: 0x407f45,
    light: 0x8eaf30,
  },
  marula: {
    thickness: 0.21,
    fork: 1.22,
    spread: 1.52,
    rise: 1.67,
    dome: 1.78,
    arms: 8,
    leaf: 1.18,
    bark: 0x765234,
    shade: 0x236954,
    light: 0x72ae42,
  },
  palm: { thickness: 0.116, fork: 4.1, spread: 1.73, bark: 0x976d44 },
}

// Carry the radial frame between successive rings instead of capping
// cylinders at the elbows. Corner cutting rounds the branch and its radius.
function wood(b, nodes, bark, sides, rounds = 1) {
  for (let step = 0; step < rounds; step++) {
    const smooth = [nodes[0]]
    for (let i = 1; i < nodes.length; i++) {
      smooth.push(lerp(nodes[i - 1], nodes[i], 0.26), lerp(nodes[i - 1], nodes[i], 0.74))
    }
    smooth.push(nodes.at(-1))
    nodes = smooth
  }
  let previous,
    across = [1, 0, 0]
  for (let i = 0; i < nodes.length; i++) {
    const p = nodes[i].slice(0, 3),
      radius = nodes[i][3]
    const axis = normal(plus((nodes[i + 1] ?? p).slice(0, 3), nodes[i - 1] ?? p, -1))
    const side = cross(axis, across)
    across = cross(side, axis)
    const row = []
    for (let j = 0; j < sides; j++) {
      const a = (turn * j) / sides
      const n = plus(
        across.map((v) => v * cos(a)),
        side,
        sin(a),
      )
      const pos = plus(p, n, radius * (1 + 0.065 * sin(5 * a + 0.71 * i)))
      row.push([pos, n, color(bark, 0.93 + 0.09 * sin(3 * a + 1)), 9])
    }
    if (previous)
      for (let k = 0; k < sides; k++) {
        const j = (k + 1) % sides
        for (const v of [previous[k], previous[j], row[k], row[k], previous[j], row[j]]) b.vertex(...v)
      }
    previous = row
  }
}

export function growTree(b, base, size, type, r) {
  const t = trees[type],
    a0 = turn * r(),
    R = t.thickness * size
  const elevation = size * t.fork * (0.84 + 0.29 * r()),
    sway = (r() - 0.5) * size * (type === 'palm' ? 1.9 : 0.58)
  const root = around(base, a0, 0.04 * size, 0.26 * size)
  const middle = around(base, a0 + 0.42, sway * 0.48, elevation * 0.54)
  const top = around(base, a0, sway, elevation)
  const swollen = type === 'baobab'
  wood(
    b,
    [
      [...base, 1.8 * R],
      [...root, R * 1.27],
      [...middle, R * (swollen ? 1.13 : 1)],
      [...top, R * 0.75],
    ],
    t.bark,
    swollen ? 15 : 10,
    2,
  )
  if (type === 'palm') {
    palm(b, top, size, r)
    return
  }
  for (let j = 0; j < 5; j++) {
    const a = a0 + j * 2.4
    wood(
      b,
      [
        [...root, R * 0.58],
        [...around(base, a, 2.4 * R, 0.09 * size), 0.11 * R],
      ],
      t.bark,
      5,
      0,
    )
  }
  const breadth = size * t.spread * (0.8 + 0.34 * r())
  for (let i = 0; i < t.arms; i++) {
    const a = a0 + i * 2.4 + (r() - 0.5) * 0.67
    const radial = i === 0 ? 0.06 : 0.53 + 0.5 * r()
    const reach = breadth * radial
    const rise = size * (t.rise + (1 - radial) * t.dome + 0.55 * (r() - 0.5))
    const start = lerp(middle, top, i === 0 ? 1 : 0.36 + 0.62 * r())
    const elbow = around(
      start,
      a + (r() - 0.5) * 0.77,
      reach * 0.66,
      (top[1] + rise - start[1]) * (0.48 + 0.21 * r()),
    )
    const crown = around(top, a, reach, rise)
    const girth = size * (swollen ? 0.168 : 0.083) * (0.9 + 0.24 * r())
    wood(
      b,
      [
        [...start, girth * 1.23],
        [...elbow, girth * 0.69],
        [...crown, 0.03 * size],
      ],
      t.bark,
      7,
      2,
    )
    for (let j = 0; j < 6; j++) {
      const heading = (turn * j) / 6 + a + r() * 0.66
      const tip = around(crown, heading, size * (0.34 + r() * 0.56), size * (0.15 + r() * 0.47))
      const joint = around(
        lerp(crown, tip, 0.53),
        heading + 0.87,
        0.148 * size,
        (r() - 0.5) * 0.19 * size,
      )
      wood(
        b,
        [
          [...crown, 0.036 * size],
          [...joint, 0.021 * size],
          [...tip, 0.011 * size],
        ],
        t.bark,
        4,
      )
      const width = size * (0.89 + 0.29 * r()) * (swollen ? 0.79 : 1)
      b.clump(
        tip[0],
        tip[1] - 0.54 * width,
        tip[2],
        width * 1.86,
        width * (type === 'acacia' ? 0.91 : 1.21),
        t.shade,
        1 + (j % 2),
        0.99,
      )
      b.clump(
        tip[0],
        tip[1] - 0.28 * width,
        tip[2],
        width * 1.57,
        width * 0.89,
        t.light,
        2 - (j % 2),
        0.91 + 0.16 * r(),
      )
      for (let m = 0; m < 10; m++) {
        const pitch = -0.68 + (m % 5) * 0.4 + 0.44 * r()
        const leaf = pitch > 0.55 ? t.light : t.shade
        b.shoots.push(
          ...tip,
          heading + m * 2.4 + r() * 0.6,
          pitch,
          width * t.leaf * (0.85 + r() * 0.53),
          ...color(leaf, 0.8 + 0.41 * r() + pitch * 0.13),
        )
      }
    }
  }
}

// A folded ribbon is shared by palm leaflets, succulent blades and reeds.
function blade(b, start, mid, tip, angle, width, rgb, brightness) {
  const ridge = around(mid, 0, 0, width * 0.36)
  const side = angle + PI * 0.5
  for (const sign of [-1, 1]) {
    const edge = around(mid, side, width * sign, 0)
    const n = [0.49 * cos(side) * sign, 0.85, 0.49 * sin(side) * sign]
    b.vertex(start, n, color(rgb, 0.47 * brightness), 11)
    b.vertex(edge, n, color(rgb, brightness * 0.87), 11, 0.47)
    b.vertex(ridge, n, color(rgb, brightness * 1.13), 11, 0.47)
    b.vertex(ridge, n, color(rgb, brightness * 1.13), 11, 0.47)
    b.vertex(edge, n, color(rgb, brightness * 0.87), 11, 0.47)
    b.vertex(tip, n, color(rgb, brightness * 1.46), 11, 1)
  }
}
function palm(b, crown, size, r) {
  for (let j = 0; j < 19; j++) {
    const a = j * 2.4 + r() * 0.37,
      spread = 0.72 + 1.05 * r()
    const lift = 0.52 + j * 0.095 + r() * 0.36
    const rib = (t) => around(crown, a, size * spread * t, size * (lift * t - 1.54 * t * t))
    const level = 0.8 + 0.27 * r() + j * 0.011
    const green = j < 4 ? 0x999037 : 0x499644
    wood(
      b,
      Array.from({ length: 6 }, (_, i) => [...rib(i / 5), size * (0.035 - i * 0.006)]),
      0x87963a,
      4,
      0,
    )
    for (let k = 1; k < 19; k++) {
      const f = k / 19,
        q = rib(f)
      for (const sign of [-1, 1]) {
        const angle = a + sign * (1.28 - 0.78 * f),
          length = (0.22 + 0.27 * sin(PI * f)) * size * (0.83 + r() * 0.25)
        const middle = around(q, angle, 0.54 * length, 0.038 * size)
        const end = around(q, angle, length, -length * (0.44 + 0.49 * r()))
        blade(b, q, middle, end, angle, size * 0.068, green, level)
      }
    }
    blade(b, rib(0.89), rib(1), rib(1.23), a, size * 0.094, green, level)
  }
}

export function aloe(b, base, size, r, bloom) {
  for (let i = 0; i < 21; i++) {
    const a = 2.4 * i + r() * 0.35,
      h = size * (0.21 + 0.039 * i),
      width = size * (0.85 - 0.032 * i)
    const tip = around(base, a, width, h)
    blade(
      b,
      base,
      around(base, a, width * 0.52, 0.58 * size),
      tip,
      a,
      0.114 * size,
      i % 3 ? 0x419881 : 0x87af43,
      0.8 + 0.3 * r(),
    )
  }
  if (!bloom) return
  for (let k = 0; k < 3; k++) {
    const dir = k * 2.4,
      top = around(base, dir, size * 0.24, size * (1.13 + 0.44 * r()))
    wood(
      b,
      [
        [...base, 0.018 * size],
        [...top, 0.012 * size],
      ],
      0x829439,
      3,
      0,
    )
    for (let j = 0; j < 10; j++) {
      const at = around(top, dir, 0.02 * size, j * 0.036 * size)
      const a = dir + j * 2.4
      blade(
        b,
        at,
        around(at, a, size * 0.061, 0.025 * size),
        around(at, a, 0.093 * size, 0.082 * size),
        a,
        0.053 * size,
        j < 6 ? 0xff5020 : 0xffb424,
        1.05,
      )
    }
  }
}

// Grasses carry a drooping awn in the sun. The cool understorey reuses
// the same paired-leaf mesh as the crowns, rooted as a radial fern.
export function understory(b, base, shade, size, r) {
  if (shade > 0.23) {
    for (let i = 0; i < 12; i++)
      b.shoots.push(
        ...base,
        i * 2.4,
        0.39 + r() * 0.9,
        size * (1 + r() * 0.65),
        ...color(0x4eac46, 0.91 + r() * 0.36),
      )
    return
  }
  for (let i = 0; i < 6; i++) {
    const a = turn * r()
    const stem = around(base, a, size * 0.32, size * (0.67 + r() * 0.45))
    const head = around(stem, a, 0.23 * size, 0.21 * size)
    const tip = around(head, a, 0.22 * size, 0.07 * size)
    blade(b, base, lerp(base, stem, 0.53), stem, a + 1.57, 0.013 * size, 0xa6963d, 1)
    blade(b, stem, head, tip, a, 0.046 * size, 0xffd05c, 1)
    for (let j = 0; j < 4; j++) {
      const p = lerp(stem, head, j * 0.25)
      const dir = a + (j % 2 ? -0.88 : 0.88)
      blade(
        b,
        p,
        around(p, dir, 0.054 * size, 0.067 * size),
        around(p, dir, 0.12 * size, 0.12 * size),
        dir,
        0.027 * size,
        0xffed9a,
        1,
      )
    }
  }
}
