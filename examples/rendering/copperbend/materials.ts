import * as representation from '@everlight/rendering/representation'
import { fade, field, random, saturate } from './basin'
import { canopySide, turf } from './sward'
import { herbarium } from './herbs'
import { atlas, seedHeads, type Specimens } from './botany'

export const sizes = {
  ...atlas,
  foliage: 1024,
  weather: 256,
  branch: 512,
  grasses: 256,
  tips: 128,
  turf: canopySide,
}
export const levels = 6

/** The immutable atlas has its own initially zeroed texture. Only skip
 * blocks that are zero in every channel, including RGB under alpha zero.
 * Merge horizontal runs and matching runs in subsequent rows. */
export function atlasRegions(image: Uint8Array, side: number) {
  const block = 16
  if (side <= 128) return [{ x: 0, y: 0, width: side, height: side, data: image }]
  const rgba = new Uint32Array(image.buffer, image.byteOffset, image.byteLength / 4)
  const occupied = (x: number, y: number) => {
    for (let j = y; j < y + block; j++) {
      const at = j * side + x
      for (let i = at; i < at + block; i++) if (rgba[i]) return true
    }
    return false
  }
  const spans: { x: number; y: number; width: number; height: number }[] = []
  const tails = new Map<number, (typeof spans)[number]>()
  for (let y = 0; y < side; y += block) {
    let start = -1
    for (let x = 0; x <= side; x += block) {
      if (x < side && occupied(x, y)) {
        if (start < 0) start = x
      } else if (start >= 0) {
        const width = x - start
        const tail = tails.get(start)
        if (tail && tail.width === width && tail.y + tail.height === y) tail.height += block
        else {
          const next = { x: start, y, width, height: block }
          tails.set(start, next)
          spans.push(next)
        }
        start = -1
      }
    }
  }
  return spans.map((region) => {
    const { x, y, width, height } = region
    const data = new Uint8Array(width * height * 4)
    for (let row = 0; row < height; row++) {
      const begin = ((y + row) * side + x) * 4
      data.set(image.subarray(begin, begin + 4 * width), row * 4 * width)
    }
    return { ...region, data }
  })
}

/** Store straight colour and area coverage separately. A transparent texel
 * must not turn a sunlit twig black in the next smaller footprint. */
export function pyramid(
  pixels: Uint8Array,
  width: number,
  mode: 'straight' | 'measured' | 'area' = 'straight',
) {
  const stack = [pixels]
  for (let level = 1; level < levels; level++) {
    const parent = stack[level - 1]
    const child = new Uint8Array(parent.length / 4)
    for (let y = 0; y < width; y += 2)
      for (let x = 0; x < width; x += 2) {
        const k = (y * width + x) * 4
        const p = y * width + x * 2
        // The tail represents integrals over four disjoint texels in the
        // camera-facing canopy projection. Missing area contributes no colour.
        if (mode === 'area') {
          for (let j = 0; j < 4; j++) {
            const a = k + j,
              b = a + 4 * width
            child[p + j] = Math.round((parent[a] + parent[a + 4] + parent[b] + parent[b + 4]) * 0.25)
          }
          continue
        }
        if (mode === 'measured' && level >= 4) {
          const area = representation.statistics.estimate(
            {
              id: 'leaf' + level + '_' + p,
              basis: 'canopy',
              direction: [0, 0, 1],
              measure: 'projected',
              band: 'rgb',
            },
            [k, k + 4, k + 4 * width, k + 4 * width + 4].map((i) => ({
              weight: 1,
              coverage: parent[i + 3] / 255,
              color: [
                (parent[i] / 255) ** 2.2,
                (parent[i + 1] / 255) ** 2.2,
                (parent[i + 2] / 255) ** 2.2,
              ] as const,
            })),
          ).area
          if (area.covered > 0) {
            for (let j = 0; j < 3; j++)
              child[p + j] = Math.round(255 * (area.integral[j] / area.covered) ** (1 / 2.2))
            child[p + 3] = Math.round((255 * area.covered) / area.mass)
          }
          continue
        }
        let a = 0,
          r = 0,
          g = 0,
          b = 0
        for (const z of [k, k + 4, k + 4 * width, k + 4 * width + 4]) {
          const w = parent[z + 3]
          r += parent[z] * w
          g += parent[z + 1] * w
          b += parent[z + 2] * w
          a += w
        }
        if (a) {
          child[p] = Math.round(r / a)
          child[p + 1] = Math.round(g / a)
          child[p + 2] = Math.round(b / a)
          child[p + 3] = Math.round(a * 0.25)
        }
      }
    stack.push(child)
    width /= 2
  }
  return stack
}

function crowns() {
  const side = sizes.foliage
  const pixels = new Uint8Array(side * side * 4)
  const roll = random(47)
  const depth = new Float32Array(128 * 256)
  const conifers = [
    [94, 121, 69],
    [110, 126, 73],
    [88, 117, 89],
    [77, 103, 69],
    [134, 143, 77],
    [81, 113, 79],
    [116, 137, 99],
    [113, 119, 59],
  ]
  const larch = [
    [244, 186, 32],
    [229, 131, 24],
    [222, 171, 41],
    [207, 94, 19],
    [243, 201, 63],
    [224, 130, 25],
    [172, 168, 42],
    [244, 180, 54],
  ]
  for (let id = 0; id < 32; id++) {
    depth.fill(-1000)
    const gold = id >= 16
    const colour = (gold ? larch : conifers)[id % 8]
    const lean = (roll() - 0.5) * 16
    const stem = (v: number) => 64 + lean * v * v + Math.sin(v * 6 + id) * 1.3
    const start = 128 * (id % 8) + side * 256 * Math.floor(id / 8)
    function dot(x: number, y: number, z: number, r: number, lum: number, bark = false) {
      const radius = r + 0.55
      const edge = Math.min(125, Math.floor(x + radius)),
        bottom = Math.min(253, Math.floor(y + radius))
      for (let b = Math.max(2, Math.ceil(y - radius)); b <= bottom; b++)
        for (let a = Math.max(2, Math.ceil(x - radius)); a <= edge; a++) {
          const gap = (a - x) * (a - x) + (b - y) * (b - y)
          if (gap > radius * radius) continue
          const q = b * 128 + a
          if (z < depth[q]) continue
          const k = (start + b * side + a) * 4
          const alpha = saturate(radius - Math.sqrt(gap) + 0.13)
          const f = lum * (1 + (0.28 * (x - a + y - b)) / radius)
          const red = (bark ? 105 : colour[0]) * f + 9
          const green = (bark ? 79 : colour[1]) * f + 13
          const blue = (bark ? 55 : colour[2]) * f + 19
          const w = pixels[k + 3] === 0 ? 1 : alpha
          pixels[k] = Math.min(255, pixels[k] * (1 - w) + red * w)
          pixels[k + 1] = Math.min(255, pixels[k + 1] * (1 - w) + green * w)
          pixels[k + 2] = Math.min(255, pixels[k + 2] * (1 - w) + blue * w)
          pixels[k + 3] = Math.round(pixels[k + 3] + (255 - pixels[k + 3]) * alpha)
          depth[q] = z
        }
    }
    const trunk = gold ? 0.72 : 1
    for (let y = 0; y < 251 * trunk; y += 0.7) {
      const v = y / 251
      dot(stem(v), 254 - y, 0, 2.9 * (1 - v / trunk) + 0.32, 0.39 + v * 0.21, true)
    }
    if (gold) {
      // Forking limbs and dense sunward clusters. Each leaf clump has its
      // own occlusion, in addition to the shadow of the crown as a whole.
      const base = 0.22 + 0.17 * roll()
      const limbs = 32 + Math.floor(26 * roll())
      const crownWidth = 29 + 12 * roll()
      for (let i = 0; i < limbs; i++) {
        const phi = i * 2.39996 + 0.8 * roll()
        const v = i / limbs
        const reach = (0.44 + 0.56 * roll()) * (0.68 + 0.32 * Math.sin(v * 4)) * (1 - 0.56 * v ** 6)
        const x = Math.sin(phi) * crownWidth * reach
        const z = Math.cos(phi) * crownWidth * reach
        const top = base + (0.903 - base) * v + 0.066 * (roll() - 0.5)
        const from = Math.max(0.1, top - 0.13 - roll() * 0.18)
        const cx = stem(top) + x,
          cy = 252 - top * 251
        for (let j = 0; j <= 85; j++) {
          const t = j / 85
          dot(
            stem(from) * (1 - t) + cx * t,
            252 - 251 * (from + (top - from) * t ** 1.4),
            z * t,
            1.1 - 0.86 * t,
            0.4 + 0.25 * t,
            true,
          )
        }
        const l = 0.33 + 0.42 * v - (0.52 * x) / 41 + (0.08 * z) / 41 + 0.28 * roll()
        for (let m = 0; m < 19; m++) {
          const a = roll() * 6.283,
            r = roll() ** 0.55
          const dx = Math.cos(a) * r,
            dy = Math.sin(a) * r
          const bright = l * (0.8 + 0.36 * roll() - 0.28 * dx - 0.25 * dy)
          const d = 1.5 + roll() * 4.6
          for (let j = 0; j < 28; j++) {
            const angle = 6.283 * roll(),
              scale = d * roll() ** 0.6
            dot(
              cx + dx * 15 + Math.cos(angle) * scale,
              cy + dy * 19 + Math.sin(angle) * scale,
              z + (1 - r) * 11 + roll() * 4,
              0.48 + 1.18 * roll(),
              bright * (0.59 + 0.79 * roll()),
            )
          }
        }
      }
    } else {
      const base = 0.06 + roll() * 0.25
      const width = 32 + roll() * 27
      const count = 106 + Math.floor(75 * roll())
      for (let i = 0; i < count; i++) {
        const level = i / count
        const v = base + (1 - base) * level
        const phi = i * 2.39996 + roll() * 0.67
        const side = Math.sin(phi),
          front = Math.cos(phi)
        const radius =
          (0.37 + 0.63 * roll()) *
          width *
          (1 - level ** 1.32) ** 0.74 *
          (0.67 + 0.33 * fade(0, 0.16, level))
        const rise = roll() * 0.2 - 0.34 + level * 0.38
        const l = 0.45 + level * 0.3 - 0.25 * side + 0.08 * front
        const shade = 0.62 + 0.48 * roll()
        for (let j = 0; j <= radius; j += 0.67) {
          const t = j / radius
          const x = stem(v) + j * side,
            z = j * front
          const y = 254 - 248 * v - j * (rise + 0.21 * t * t)
          dot(x, y, z, 0.86 - 0.69 * t, l * 0.76, true)
          const tuft = (0.23 + roll() * 0.8) * (1 - 0.65 * t) * (1 - 0.68 * level)
          const w = tuft * 11
          const dir = roll() > 0.5 ? 1 : -1
          const green = l * shade * (0.42 + 0.79 * t + 0.12 * roll())
          for (let m = 0; m <= w; m += 0.72) {
            const r = dir * m + 0.85 * (roll() - 0.5)
            const twigX = x + side * m * 0.56 + front * r,
              twigY = y + (0.65 - level) * m - m * m * 0.083
            const twigZ = z + front * m * 0.56 - side * r
            dot(twigX, twigY, twigZ, 0.65 + roll() * 0.83, green * (0.72 + 0.55 * roll()))
            dot(
              twigX + 0.66 * side,
              twigY - 1.6 * roll(),
              twigZ + 0.2,
              0.45 + 0.66 * roll(),
              green * (0.82 + 0.82 * roll()),
            )
          }
        }
      }
    }
  }
  return pyramid(pixels, side, 'measured')
}
/** Branchlets and leaf sprays grow along the same local y axis used by
 * the curved limb. Keep small windows of open sky between shoots. Reuse
 * the texels at different scales and orientations on the secondary forks. */
function sprays() {
  const width = sizes.branch
  const pixels = new Uint8Array(width * width * 4)
  const roll = random(1379)
  for (let slot = 0; slot < 8; slot++) {
    const origin = (slot % 4) * 128 + Math.floor(slot / 4) * width * 256
    const broad = slot >= 6
    // Straight RGB and alpha, including at the partly covered perimeter.
    function grain(x: number, y: number, r: number, light: number, type = 0) {
      const red = type === 1 ? 112 : broad ? 235 : type === 2 ? 158 : 107
      const green = type === 1 ? 74 : broad ? (slot === 6 ? 167 : 183) : type === 2 ? 174 : 132
      const blue = type === 1 ? 51 : broad ? 42 : type === 2 ? 81 : 69
      for (let j = Math.max(2, Math.ceil(y - r - 0.55)); j <= Math.min(253, y + r + 0.55); j++)
        for (let i = Math.max(2, Math.ceil(x - r - 0.55)); i <= Math.min(125, x + r + 0.55); i++) {
          const d = Math.sqrt((i - x) ** 2 + (j - y) ** 2)
          const amount = saturate(r + 0.55 - d)
          if (!amount) continue
          const k = (origin + i + j * width) * 4
          const lit = light * (1 + (0.22 * (x - i + y - j)) / (r + 0.55))
          const a = (pixels[k + 3] / 255) * (1 - amount) + amount
          const weight = amount / a
          pixels[k] = Math.min(255, pixels[k] * (1 - weight) + (red * lit + 6) * weight)
          pixels[k + 1] = Math.min(255, pixels[k + 1] * (1 - weight) + (green * lit + 9) * weight)
          pixels[k + 2] = Math.min(255, pixels[k + 2] * (1 - weight) + (blue * lit + 11) * weight)
          pixels[k + 3] = Math.round(a * 255)
        }
    }
    function stroke(x: number, y: number, dx: number, dy: number, r: number, l: number, type = 0) {
      const n = Math.ceil(Math.hypot(dx, dy) * 1.24)
      for (let i = 0; i <= n; i++) {
        const t = i / n
        const w = broad && type === 0 ? 0.17 + 0.93 * Math.sin(Math.PI * t) ** 0.78 : 1 - 0.69 * t * t
        grain(x + dx * t, y + dy * t, w * r, l * (0.81 + 0.37 * t), type)
      }
    }
    function brush(x: number, y: number, dx: number, dy: number, light: number, growth: number) {
      const n = Math.floor(Math.hypot(dx, dy) * 1.61)
      stroke(x, y, dx, dy, 0.79, light * 0.71, 1)
      for (let i = 0; i < n; i++) {
        const t = (i + roll()) / n,
          k = i % 2 === 0 ? 1 : -1
        const angle = Math.atan2(dy, dx) + k * (0.39 + 0.97 * roll()) * (1 - 0.49 * t ** 3)
        const w = (1.71 + roll() * 5.68) * (0.69 + 0.31 * growth)
        const a = light * (0.49 + 0.49 * t + 0.57 * roll())
        stroke(
          x + dx * t,
          y + dy * t,
          Math.cos(angle) * w,
          Math.sin(angle) * w,
          0.33 + roll() * 0.37,
          a,
          t > 0.88 && growth > 0.8 && roll() > 0.57 ? 2 : 0,
        )
      }
      grain(x + dx, y + dy, 0.78 + roll() * 0.72, light * 0.83, growth > 0.83 ? 2 : 0)
    }
    const trunk = (t: number) => 64 + 4 * t * Math.sin(9 * t + slot)
    for (let i = 0; i < 242; i++) grain(trunk(i / 242), 253 - i, 1.41 - i * 0.004, 0.77, 1)
    const count = broad ? 18 : 26 + (slot % 3) * 4
    for (let j = 0; j < count; j++) {
      const t = (j + roll()) / count
      const v = broad ? 0.173 + 0.751 * t : 0.049 + 0.858 * t
      const k = j % 2 ? 1 : -1
      const span = (0.54 + 0.46 * roll()) * (0.63 + 0.37 * fade(0, 0.29, t)) * (1 - 0.78 * t * t)
      const dx = k * (broad ? 42 : 46) * span,
        dy = -(broad ? 21 + roll() * 37 : 9 + roll() * 28) * (1 - 0.63 * t * t)
      const x = trunk(v),
        y = 253 - v * 242
      const colour = (0.47 + 0.36 * v + 0.349 * roll()) * (k === 1 ? 0.91 : 1.09)
      if (broad) {
        stroke(x, y, dx, dy, 0.98, colour * 0.74, 1)
        const groups = 3 + Math.floor(3 * roll())
        for (let h = 0; h < groups; h++) {
          const u = (h + 1) / groups
          const tx = x + dx * u,
            ty = y + dy * u
          const a = (roll() - 0.5) * 25,
            b = -4 - 13 * roll()
          stroke(tx, ty, a, b, 0.67, colour * 0.71, 1)
          const variation = 0.669 + roll() * 0.59
          for (let n = 0; n < 10; n++) {
            const r = 0.23 + 0.76 * roll()
            const theta = 6.283 * roll()
            const l = 3.5 + roll() * 4.6
            const f = colour * variation * (0.675 + 0.608 * roll() + 0.16 * r)
            stroke(
              tx + a * r,
              ty + b * r,
              Math.cos(theta) * l,
              -0.52 * l + Math.sin(theta) * l,
              0.94 + 1.02 * roll(),
              f,
            )
          }
        }
      } else {
        brush(x, y, dx, dy, colour, v)
        const count = 2 + Math.floor(3 * roll())
        for (let i = 0; i < count; i++) {
          const p = 0.27 + (0.64 * (i + roll())) / count
          const phi = Math.atan2(dy, dx) + (i % 2 === 1 ? -1 : 1) * (0.58 + roll() * 0.82)
          const length = (5 + 15 * roll()) * (1 - 0.61 * t * t)
          brush(
            x + p * dx,
            y + p * dy,
            Math.cos(phi) * length,
            Math.sin(phi) * length,
            colour * (0.74 + roll() * 0.63),
            v,
          )
        }
      }
    }
    if (!broad) brush(trunk(0.84), 49, 2, -39, 1.13, 1)
  }
  return pyramid(pixels, width)
}
/** Two terminal shoots, each with needles splaying away from its axis.
 * The close-up mesh bends across the midrib. The deciduous form uses its
 * own geometric outline on these same two faces. */
function needles() {
  const w = sizes.tips,
    pixels = new Uint8Array(w * w * 4)
  const next = random(1111)
  for (let k = 0; k < 2; k++) {
    const dot = (x: number, y: number, r: number, l: number, bud = false) => {
      for (let b = Math.max(1, Math.floor(y - r)); b <= Math.min(w - 2, y + r + 1); b++)
        for (let a = Math.max(1, Math.floor(x - r)); a <= Math.min(w / 2 - 2, x + r + 1); a++) {
          const weight = saturate(r + 0.54 - Math.hypot(a - x, b - y))
          if (!weight) continue
          const p = 4 * (k * (w / 2) + a + b * w)
          const alpha = (pixels[p + 3] / 255) * (1 - weight) + weight
          const mix = weight / alpha
          const ink = (value: number, offset: number) =>
            Math.min(255, Math.round((1 - mix) * pixels[p + offset] + mix * l * value))
          pixels[p] = ink(bud ? 185 : 104, 0)
          pixels[p + 1] = ink(bud ? 197 : 139, 1)
          pixels[p + 2] = ink(bud ? 98 : 79, 2)
          pixels[p + 3] = Math.round(alpha * 255)
        }
    }
    for (let i = 0; i < 105; i++) dot(32, 126 - i, 1.43 - 0.006 * i, 0.52 + i * 0.004)
    for (let j = 0; j < 115; j++) {
      const t = j / 115
      const tilt = (0.19 + 0.979 * next()) * (1 - 0.74 * t ** 5)
      const d = (9 + next() * 19) * (1 - 0.34 * t * t)
      const x = Math.sin(tilt) * (j % 2 ? 1 : -1),
        y = Math.cos(tilt)
      const colour = 0.38 + 0.46 * next() + t * 0.31
      for (let m = 0; m < d; m += 0.68) {
        const q = m / d
        dot(
          32 + x * m,
          119 - 94 * t - m * y,
          1.082 - 0.74 * q * q,
          colour * (0.672 + q * 0.56),
          k === 1 && t > 0.8,
        )
      }
    }
  }
  return pyramid(pixels, w)
}
function turbulence() {
  const n = field(481),
    next = random(33),
    w = sizes.weather
  const data = new Uint8Array(w * w * 4)
  for (let i = 0; i < w * w; i++) {
    let x = (i % w) / w,
      y = Math.floor(i / w) / w
    const f = (m: number) => n(x * m, y * m, m - 1)
    const ridge = (m: number) => 1 - Math.abs(n((x + y) * m, (y - x) * m, m - 1))
    data[4 * i] = Math.round(
      128 + 59 * f(4) + 31 * f(8) + 19 * f(16) + 10 * f(32) + 5 * f(64) + 2 * f(128),
    )
    data[4 * i + 1] = Math.round(
      99 * ridge(8) + 66 * ridge(16) + 48 * ridge(32) + 30 * ridge(64) + 12 * ridge(128),
    )
    data[4 * i + 2] = Math.round(next() * 255)
    data[4 * i + 3] = 255
  }
  return pyramid(data, w)
}
export function materials(scans?: Specimens) {
  // Recording devices exercise the same resources without a DOM image decoder.
  const neutral = (side: number) => new Uint8Array(4 * side * side).fill(128)
  return {
    rind: pyramid(scans?.rind ?? neutral(atlas.rind), atlas.rind, 'area'),
    lamina: pyramid(seedHeads(scans?.lamina ?? neutral(atlas.lamina)), atlas.lamina),
    turf: pyramid(turf(), canopySide, 'area'),
    foliage: crowns(),
    weather: turbulence(),
    tips: needles(),
    branch: sprays(),
    grasses: pyramid(herbarium(sizes.grasses), sizes.grasses),
  }
}
