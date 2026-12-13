// Bare and grass-covered fans of broken stone, generated once at authoring
// time. A unit of height and a texel have the same physical length here.
// Run npm run build:core && node scripts/talus.mjs with ImageMagick 7.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { clamp, hash, noise } from 'astra-engine/core'

const side = 1024
const index = (x, y) => (x & (side - 1)) + side * (y & (side - 1))
const height = new Float32Array(side * side)
const stone = new Float32Array(side * side)
const out = Buffer.alloc(side * side * 3)

function deposit(n, min, max, seed) {
  // An ellipse in a random frame is clipped by four sloping planes.
  // Overlaps keep the top height and its pigment. Write through the wrap
  // before differentiating, so every mip can use periodic addressing.
  for (let k = 0; k < n; k++) {
    const r = (lane) => hash(k, lane, seed)
    const x = side * r(0),
      y = side * r(1)
    const reach = min + (max - min) * r(2) ** 1.62
    const bearing = 2 * Math.PI * r(3)
    const cs = Math.cos(bearing),
      sn = Math.sin(bearing)
    const aspect = 0.34 + r(4) * 0.61
    const high = (0.27 + 0.68 * r(5)) * reach
    const first = 0.48 + r(6) * 0.85,
      second = 0.56 + r(7) * 0.66
    const colour = 0.41 + r(8) * 0.28
    const bias = r(9) - 0.5,
      tilt = r(10) - 0.5
    const q = noise((8 * x) / side, (8 * y) / side, 398, 7)
    if (r(11) > 0.32 + q) continue
    for (let j = Math.ceil(y - reach); j <= y + reach; j++)
      for (let i = Math.ceil(x - reach); i <= x + reach; i++) {
        const u = ((i - x) * cs + (j - y) * sn) / reach
        const v = ((j - y) * cs - (i - x) * sn) / (aspect * reach)
        const circle = 1 - u * u - v * v
        if (circle <= 0) continue
        const z = Math.min(
          Math.sqrt(circle),
          0.87 + u * bias - v * tilt,
          first - 0.79 * u + 0.41 * v,
          second - 0.88 * v - 0.54 * u,
          1.06 + 0.91 * u + 0.25 * v,
        )
        const p = index(i, j)
        if (z * high > height[p]) {
          height[p] = z * high
          stone[p] = colour
        }
      }
  }
}
deposit(940, 4, 25, 4803)
deposit(9100, 1.8, 8.7, 1902)
deposit(43500, 0.66, 3.8, 518)
const at = (x, y) => height[index(x, y)]
const byte = (v) => Math.round(255 * clamp(v))
let sum = 0
for (let j = 0; j < side; j++)
  for (let i = 0; i < side; i++) {
    const p = index(i, j)
    const x = at(i - 1, j) - at(i + 1, j),
      y = at(i, j - 1) - at(i, j + 1)
    const d = 0.5 / Math.hypot(x, y, 2)
    // Four short baselines estimate sky occlusion below each outcrop.
    let ao = 0
    for (const radius of [1, 2, 5, 12]) {
      const aperture = (z) => clamp((z - height[p]) / radius)
      ao +=
        (aperture(at(i - radius, j)) +
          aperture(at(i + radius, j)) +
          aperture(at(i, j - radius)) +
          aperture(at(i, j + radius))) /
        16
    }
    out[p * 3] = byte(0.5 + d * x)
    out[p * 3 + 1] = byte(0.5 - d * y)
    const value = (stone[p] || 0.51 - 0.045 * hash(i, j, 21)) * (1 - 0.86 * ao)
    sum += value
    out[p * 3 + 2] = byte(value)
  }
const offset = Math.round(119 - (255 * sum) / (side * side))
for (let i = 2; i < out.length; i += 3) out[i] = clamp(out[i] + offset, 0, 255)
const jpg = execFileSync(
  'magick',
  [
    '-size',
    side + 'x' + side,
    '-depth',
    '8',
    'RGB:-',
    '-sampling-factor',
    '4:4:4',
    '-quality',
    '94',
    'jpg:-',
  ],
  { input: out, maxBuffer: 8388608 },
)
await writeFile('assets/tundra/talus.jpg', jpg)
console.log('talus.jpg', jpg.length, createHash('sha256').update(jpg).digest('hex'))
