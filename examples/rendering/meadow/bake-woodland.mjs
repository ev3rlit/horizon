// Run node examples/rendering/meadow/bake-woodland.mjs to rebuild the meadow's
// transparent tree cards. The 3D crowns, wood, foliage and lighting are original.
// Distances below are in arbitrary growth units, y up. Side 0 looks down +z.
import { writeFileSync } from 'node:fs'
import { PNG } from 'pngjs'

const size = 768
const leafCount = 1280

// A ground contact shadow cannot describe sunlight deep in a crown. Project
// individual shoots onto the sun plane in eight azimuths and keep the openness
// of each sprig, not a single brightness for the whole tree. 8 x 3 bits fit
// exactly in the significand of the unused fourth component of its end point.
function shelter(parts, buds, norm) {
  const resolution = 256
  const result = new Uint32Array(buds.length)
  const sun = new Float32Array(resolution * resolution)
  const scale = norm * resolution * 0.68
  for (let n = 0; n < 8; n++) {
    const phi = (n * Math.PI) / 4,
      c = Math.cos(phi),
      s = Math.sin(phi)
    function project([x, y, z]) {
      const a = c * x - s * z,
        b = s * x + c * z
      const i = Math.floor(resolution * 0.5 + (0.219512 * a + 0.97561 * b) * scale)
      const j = Math.floor(
        resolution * 0.5 + (0.34694 * a + 0.9346 * (y - 0.5 / norm) - 0.07806 * b) * scale,
      )
      return [i + j * resolution, (-a + 0.39 * y + 0.225 * b) * scale]
    }
    sun.fill(-1024)
    for (const [start, end, r] of parts) {
      const [i, d] = project(end)
      const [j, e] = project(start)
      sun[i] = Math.max(sun[i], d + r * scale)
      sun[j] = Math.max(sun[j], e + r * scale)
    }
    for (const [k, [, point]] of buds.entries()) {
      const [at, d] = project(point)
      let direct = 0
      for (let i = -3; i <= 3; i++)
        for (let j = -3; j <= 3; j++) {
          const diff = Math.max(0, sun[at + i * resolution + j] - d - 2)
          direct += 1 / (1 + diff * 0.25)
        }
      result[k] |= Math.round(direct / 7) << (3 * n)
    }
  }
  return result
}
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
    fibres = [],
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
    if (!bole) fibres.push({ points, width })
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
  return { parts, trunk, branches, sprigs, fibres }
}

// Orthographic z and sun maps, both derived from the same varied branch skeleton.
// A 45-degree ring between the side views and the zenith keeps the
// trunk and canopy separate on a hillside or during a flyover.
const records = []
// One row per species. Eight horizontal projections and one overhead view.
// Bake with 2x2 supersampling to keep the small needles and twig silhouettes.
const side = size / 2
const sheet = new PNG({ width: side * 9, height: side * 9 })
const tilted = new PNG({ width: side * 8, height: side * 8 })
const layer = new Uint8Array(size * size * 4)
function resolve(cell, sector, target = sheet) {
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      const out = 4 * (sector * side + x + (cell * side + y) * target.width)
      const at = 8 * (x + y * size)
      let a = 0,
        r = 0,
        g = 0,
        b = 0
      for (const i of [at, at + 4, at + 4 * size, at + 4 * size + 4]) {
        const alpha = layer[i + 3]
        a += alpha
        r += layer[i] * alpha
        g += layer[i + 1] * alpha
        b += layer[i + 2] * alpha
      }
      if (!a) continue
      target.data[out] = Math.round(r / a)
      target.data[out + 1] = Math.round(g / a)
      target.data[out + 2] = Math.round(b / a)
      target.data[out + 3] = Math.min(255, Math.round(a * 0.287))
    }
}
// Follow the exact parent objects chosen by each sprig. Width sorting of
// the distant mesh alone would omit thin links and kinked lateral forks.
const paths = []
function supports(fibres, buds) {
  const source = new Map()
  for (const { points, width } of fibres) {
    const n = points.length - 1
    const gauge = (k) => Math.max(0.19, width * (1.08 - 0.96 * Math.pow(k / n, 1.29)))
    // Two adjacent rings share their centre, tangent, radius and bark
    // coordinate exactly. Use one pole throughout a limb, including bends.
    const delta = (a, b) => b.map((v, k) => v - a[k])
    const normals = points.map((_, i) => {
      const d = delta(points[Math.max(0, i - 1)], points[Math.min(n, i + 1)])
      const length = Math.hypot(...d)
      return d.map((x) => x / length)
    })
    const pole = Math.max(...normals.map((v) => Math.abs(v[2]))) > 0.94 ? -1 : 1
    let length = 0.01
    const frames = normals.map((normal, i) => {
      if (i) length += Math.hypot(...delta(points[i - 1], points[i]))
      return [...normal, length * pole]
    })
    for (let j = 1; j <= n; j++)
      source.set(points[j], [points[j - 1], points[j], gauge(j - 1), gauge(j), frames[j - 1], frames[j]])
  }
  const used = new Set()
  for (const [start] of buds) {
    let curr = start
    while (source.has(curr) && !used.has(curr)) {
      used.add(curr)
      curr = source.get(curr)[0]
    }
  }
  return [...used].map((id) => source.get(id))
}
function paint({ parts, trunk, branches, sprigs, fibres }, cell, tint) {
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
  const buds = Array.from({ length: leafCount }, (_, k) => {
    const [p, q, v] = sprigs[Math.floor((k * sprigs.length) / leafCount)]
    if (sprigs.length >= leafCount) return [p, q, v]
    // Conifers have fewer sprays. Split the needles between the end and
    // the base of each shoot without scattering disconnected duplicates.
    const t = 0.36 + 0.75 * ((k * 0.61803398875) % 1)
    return [p, q.map((a, i) => p[i] + (a - p[i]) * t), v]
  })
  // Keep adjacent segments in one group for the spatial selection.
  const limbsAtEye = supports(fibres, [...buds, ...limbs.slice(0, 320).map((segment) => [segment[1]])])
  const projected = (frame) => [frame[0], frame[1], frame[2], frame[3] * norm]
  const pathsForSpecies = limbsAtEye.map(([p, q, w, end, a, b]) => [
    ...pt(p),
    w * norm,
    ...pt(q),
    end * norm,
    ...projected(a),
    ...projected(b),
  ])
  paths.push(pathsForSpecies)
  const openings = shelter(parts, buds, norm)
  for (const [k, [p, q, v]] of buds.entries()) records.push(...pt(p), v, ...pt(q), openings[k])
  const sun = new Float32Array(size * size).fill(-1e4)
  const front = new Float32Array(size * size).fill(-1e4)
  let c = 1,
    si = 0
  function project(p, view) {
    const x = (p[0] * c - p[2] * si) * scale
    const y = p[1] * scale,
      z = (p[2] * c + p[0] * si) * scale
    if (view === 0) return [size * 0.5 + x, size - 7 - y, -z]
    if (view === 3) {
      // A 1.25-height frame includes the diagonal extent of the crown.
      const upright = y - size * 0.5
      return [
        size * 0.5 + x / 1.065,
        size * 0.5 - ((upright + z) * Math.SQRT1_2) / 1.25,
        (upright - z) * Math.SQRT1_2,
      ]
    }
    if (view === 1) return [size * 0.5 + x, size * 0.5 + z, y]
    return [
      size * 0.5 + (0.33 * x + 0.944 * z) * 0.8,
      size * 0.5 - (0.44 * x + 0.885 * (y - size * 0.5) - 0.155 * z) * 0.8,
      -0.835 * x + 0.466 * y + 0.292 * z,
    ]
  }
  for (let sector = 0; sector < 17; sector++) {
    const turn = sector >= 9 ? sector - 9 : sector
    c = Math.cos((turn * Math.PI) / 4)
    si = Math.sin((turn * Math.PI) / 4)
    sun.fill(-1e4)
    layer.fill(0)
    for (const view of [2, sector >= 9 ? 3 : sector === 8 ? 1 : 0]) {
      front.fill(-1e4)
      for (const [a, b, width, leaf, variation] of parts) {
        const aHeight = a[1] * scale,
          bHeight = b[1] * scale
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
              0.75 +
              0.25 *
                Math.min(
                  1,
                  Math.max(
                    0,
                    (view === 3
                      ? (aHeight + (bHeight - aHeight) * t) / size
                      : view === 0
                        ? 1 - j / size
                        : depth / size) * 1.35,
                  ),
                )
            const color = leaf ? tint : [92, 68, 46]
            const at = 4 * idx
            for (let c = 0; c < 3; c++)
              layer[at + c] = Math.min(
                255,
                Math.round(
                  color[c] * variation * (0.32 * ao + light * [0.85, 0.76, 0.6][c]) + [5, 8, 10][c],
                ),
              )
            layer[at + 3] = Math.round(255 * Math.min(1, Math.max(0.15, radius + 0.55 - r)))
          }
      }
    }
    resolve(cell, turn, sector >= 9 ? tilted : sheet)
  }
}
for (const [cell, preset] of species.entries()) {
  const tree = grow(preset, cell >= 4)
  console.log(cell, tree.parts.length, tree.trunk.length, tree.branches.length, tree.sprigs.length)
  paint(tree, cell, preset[4])
}
// The leading records still describe the same 8 distant variants. Then
// one range per species addresses the complete paths in blocks of 16.
const group = 16,
  first = records.length / 8
const header = new Array(8 * 8).fill(0)
records.push(...header)
for (const [i, limbs] of paths.entries()) {
  const offset = records.length / 8
  records[(first + i) * 8] = offset
  records[(first + i) * 8 + 1] = limbs.length
  for (const segment of limbs) records.push(...segment)
  while ((records.length / 8 - offset) % (2 * group))
    records.push(0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0.001, 0, 1, 0, 0.001)
}
console.log('Woodland records:', records.length / 8)
writeFileSync(new URL('./skeleton.bin', import.meta.url), Buffer.from(new Float32Array(records).buffer))
writeFileSync(new URL('./woodland.png', import.meta.url), PNG.sync.write(sheet))

writeFileSync(new URL('./oblique.png', import.meta.url), PNG.sync.write(tilted))
