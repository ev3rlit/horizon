// Run node examples/rendering/meadow/bake-woodland.mjs to rebuild the meadow's
// transparent tree cards. The 3D crowns, wood, foliage and lighting are original.
// Distances below are in arbitrary growth units, y up, view from positive z.
import { writeFileSync } from 'node:fs'
import { PNG } from 'pngjs'

const size = 768
const species = [
  // seed, radius of crown, height of lowest live bough, wood radius, leaf tint
  [711, 264, 186, 12, [145, 132, 67]],
  [812, 219, 217, 10, [153, 131, 53]],
  [915, 278, 205, 14, [139, 124, 58]],
  [167, 188, 108, 9, [143, 135, 79]],
  [121, 205, 236, 10, [121, 109, 56]],
  [309, 142, 122, 8, [103, 100, 57]],
  [208, 174, 183, 10, [120, 118, 74]],
  [697, 148, 205, 9, [109, 105, 68]],
]

function grow([seed, reach, base, radius], pine) {
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
  const between = (a, b) => a + (b - a) * random()
  const vary = (n) => between(-n, n)
  const add = ([x, y, z], a, w, h) => [x + Math.cos(a) * w, y + h, z + Math.sin(a) * w]
  const parts = [],
    trunk = [],
    branches = [],
    sprigs = []
  const length = 700
  // Represent both wood and leaves as round strokes. Subdivide long branches
  // so twists, changing thickness and the forking sites stay connected.
  function branch(start, a, span, up, width, bend, bole = false) {
    const points = [start]
    let p = start
    const n = Math.ceil(Math.hypot(span, up) / 10) + 1
    let drift = 0
    for (let i = 1; i <= n; i++) {
      const t = i / n
      drift += vary(0.12)
      const end = add(p, a + drift + vary(0.14), span / n, (up + (2 * t - 1) * bend) / n + vary(1.7))
      parts.push([p, end, Math.max(0.29, width * (bole ? 1 : 1.03 - 0.76 * t)), 0, between(0.85, 1.13)])
      points.push(end)
      p = end
    }
    if (bole) trunk.push([start, p, width])
    else if (width >= 0.67) {
      // Keep the knots of the large forks; a straight line from end to end
      // would leave the side shoots hanging in air.
      const knots = Math.min(n, Math.ceil(Math.hypot(span, up) / (width > 2 ? 27 : 57)))
      const dir = (t) => points[Math.round(n * t)]
      const gauge = (t) => width * (1.08 - 0.96 * t ** 1.29)
      const segments = []
      for (let j = 0; j < knots; j++) {
        const start = j / knots,
          end = (j + 1) / knots
        segments.push([dir(start), dir(end), gauge(start), gauge(end)])
      }
      branches.push({ width, segments })
    }
    return (t) => points[Math.round(t * n)]
  }
  function leaves(p, a, count, vitality) {
    const spread = pine ? between(1.5, 4.8) : between(3, 8)
    const elevation = between(-2, 4)
    for (let i = 0; i < count; i++) {
      const start = add(p, between(0, 6.28), spread * Math.sqrt(random()), vary(spread * 0.72))
      const tilt = a + vary(1.8)
      const end = add(start, tilt, between(1.3, 5.7), elevation + vary(3))
      const width = pine ? between(0.38, 0.92) : between(0.65, 1.66)
      parts.push([start, end, width, 1, vitality * between(0.6, 1.4)])
    }
  }
  function spray(origin, a, span, up, vitality) {
    const axis = branch(origin, a, span, up, 0.55, vary(6))
    sprigs.push([origin, axis(1), vitality])
    for (let j = 0; j < 6; j++) {
      const dir = a + (j % 2 ? -1 : 1) * between(0.35, 1.64)
      const bud = branch(axis(between(0.22, 1)), dir, between(2, 13), between(-3, 12), 0.31, 0)
      leaves(bud(1), dir, pine ? 17 : 11, vitality)
    }
  }
  function limb(p, a, span, rise, width, order) {
    const axis = branch(p, a, span, rise, width, pine ? between(4, 29) : vary(18))
    const count = order ? (pine ? 5 : 4) : pine ? 4 : 6
    const vitality = between(0.79, 1.17)
    for (let j = 0; j < count; j++) {
      const f = (j + random()) / count
      const q = axis((pine ? 0.3 : 0.17) + f * (pine ? 0.7 : 0.83))
      const dir = a + (j % 2 ? 1 : -1) * between(0.2, 1.56) * (1.25 - 0.48 * f)
      if (order) {
        const reach = span * between(0.29, 0.59) + 5
        const h = pine ? between(-6, 20) : rise * between(0.16, 0.76) + between(2, 31)
        limb(q, dir, reach, h, width * 0.48, order - 1)
      } else {
        spray(q, dir, between(5, 24), pine ? between(1, 20) : between(5, 24), vitality)
      }
    }
  }
  let p = [0, 0, 0]
  let a = random() * Math.PI * 2
  const lean = vary(0.064)
  while (p[1] < length) {
    const h = between(7, 19)
    const thickness = radius * (1 - p[1] / (length + 10)) ** 0.7 * (p[1] < 25 ? 1.32 : 1)
    p = branch(p, vary(0.45), (lean + vary(pine ? 0.11 : 0.37)) * h, h, thickness * 1.04, 0, true)(1)
    a += 2.39996 + vary(0.6)
    const t = (p[1] - base) / (length - base)
    if (t < 0 || random() < (pine ? 0.22 : 0.38)) {
      if (pine && p[1] > 85 && random() < 0.58) {
        const bare = branch(p, a, between(9, 48), vary(18), between(0.7, 1.7), 21)
        branch(bare(0.66), a + vary(1.3), between(6, 21), vary(16), 0.76, 8)
      }
      continue
    }
    const span = reach * between(0.54, 1.03) * (pine ? 1 - t * t : Math.sqrt(Math.max(0, 1 - t * t)))
    const rise = pine ? between(-0.25, 0.22) * span + t * 44 : between(0.16, 0.66) * span + 14
    limb(p, a, span, rise, Math.max(1, thickness * (pine ? 0.38 : 0.73)), pine ? 1 : 2)
  }
  return { parts, trunk, branches, sprigs }
}

// Orthographic z and sun maps, both derived from the same varied branch skeleton.
// Bake a second projection so that the crowns do not collapse during a flyover.
const records = []
const sheet = new PNG({ width: size * 4, height: size * 4 })
function paint({ parts, trunk, branches, sprigs }, cell, tint) {
  let scale = 0
  for (const [p, q, w] of parts)
    for (const [x, y, z] of [p, q])
      scale = Math.max(scale, y + w, 2 * Math.abs(x) + 2 * w, 2 * Math.abs(z) + 2 * w)
  scale = (size - 20) / scale
  const norm = scale / size
  const pt = (v) => v.map((x) => x * norm)
  for (let k = 0; k < 64; k++) {
    const part = trunk[k]
    if (!part) {
      records.push(0, 0, 0, 0, 0, 0, 0, 0)
      continue
    }
    const [p, q, w] = part
    records.push(...pt(p), w * norm, ...pt(q), (trunk[k + 1]?.[2] ?? 0.4) * norm)
  }
  const limbs = branches.sort((a, b) => b.width - a.width).flatMap((b) => b.segments)
  for (let k = 0; k < 320; k++) {
    const part = limbs[k]
    if (!part) {
      records.push(0, 0, 0, 0, 0, 0, 0, 0)
      continue
    }
    const [p, q, w, end] = part
    records.push(...pt(p), w * norm, ...pt(q), end * norm)
  }
  for (let k = 0; k < 512; k++) {
    const [p, q, v] = sprigs[Math.floor((k * sprigs.length) / 512)]
    records.push(...pt(p), v, ...pt(q), norm)
  }
  const sun = new Float32Array(size * size).fill(-1e4)
  const front = new Float32Array(size * size).fill(-1e4)
  function project(p, view) {
    const [x, y, z] = p.map((v) => v * scale)
    if (view === 0) return [size * 0.5 + x, size - 7 - y, z]
    if (view === 1) return [size * 0.5 + x, size * 0.5 + z, y]
    return [
      size * 0.5 + (0.33 * x + 0.944 * z) * 0.8,
      size * 0.5 - (0.44 * x + 0.885 * (y - size * 0.5) - 0.155 * z) * 0.8,
      -0.835 * x + 0.466 * y + 0.292 * z,
    ]
  }
  for (const view of [2, 0, 1]) {
    front.fill(-1e4)
    const ox = (cell % 4) * size,
      oy = (Math.floor(cell / 4) + view * 2) * size
    for (const [a, b, width, leaf, variation] of parts) {
      const [x, y, z] = project(a, view),
        [ex, ey, ez] = project(b, view)
      const [u, v, s] = project(a, 2),
        [eu, ev, es] = project(b, 2)
      const dx = ex - x,
        dy = ey - y,
        l = 1 / Math.max(0.01, dx * dx + dy * dy)
      const radius = width * scale
      for (
        let j = Math.max(0, Math.floor(Math.min(y, ey) - radius));
        j <= Math.min(size - 1, Math.ceil(Math.max(y, ey) + radius));
        j++
      )
        for (
          let i = Math.max(0, Math.floor(Math.min(x, ex) - radius));
          i <= Math.min(size - 1, Math.ceil(Math.max(x, ex) + radius));
          i++
        ) {
          const t = Math.max(0, Math.min(1, ((i - x) * dx + (j - y) * dy) * l))
          const a = i - x - dx * t,
            b = j - y - dy * t,
            r = Math.sqrt(a * a + b * b)
          if (r > radius + 0.33) continue
          const idx = i + j * size,
            depth = z + (ez - z) * t + Math.sqrt(Math.max(0, radius * radius - r * r))
          if (view === 2) {
            sun[idx] = Math.max(sun[idx], depth)
            continue
          }
          if (front[idx] >= depth) continue
          front[idx] = depth
          const offset = Math.round(u + (eu - u) * t) + Math.round(v + (ev - v) * t) * size
          const gap = sun[offset] - s - (es - s) * t - width * 1.38
          const dot = Math.max(0, 0.48 - (a * 0.84 + b * 0.47) / (radius + 0.001))
          const light = (gap < 3 ? 1 : gap < 14 ? 0.57 : gap < 55 ? 0.21 : 0) * (0.32 + dot * 0.69)
          const ao =
            0.75 + 0.25 * Math.min(1, Math.max(0, (view === 0 ? 1 - j / size : depth / size) * 1.35))
          const color = leaf ? tint : [92, 68, 46]
          const at = 4 * ((j + oy) * sheet.width + i + ox)
          for (let c = 0; c < 3; c++)
            sheet.data[at + c] = Math.min(
              255,
              Math.round(
                color[c] * variation * (0.32 * ao + light * [0.85, 0.76, 0.6][c]) + [5, 8, 10][c],
              ),
            )
          sheet.data[at + 3] = Math.round(255 * Math.min(1, Math.max(0.15, radius + 0.55 - r)))
        }
    }
  }
}
for (const [cell, preset] of species.entries()) {
  const tree = grow(preset, cell >= 4)
  console.log(cell, tree.parts.length, tree.trunk.length, tree.branches.length, tree.sprigs.length)
  paint(tree, cell, preset[4])
}
writeFileSync(new URL('./skeleton.bin', import.meta.url), Buffer.from(new Float32Array(records).buffer))
writeFileSync(new URL('./woodland.png', import.meta.url), PNG.sync.write(sheet))
