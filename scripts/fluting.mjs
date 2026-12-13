// Periodic procedural data for metre-scale erosion on steep faces. The
// renderer reuses the packed gradient and value format of surfaces.mjs.
// Regenerate with npm run build:core && node scripts/fluting.mjs.
import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { clamp, hash, mix, smooth } from 'astra-engine/core'

const side = 1024,
  mask = side - 1
const step = 160 / side
const at = (i, j) => (i & mask) + (j & mask) * side
const relief = new Float32Array(side * side)
const value = new Float32Array(side * side)
const result = Buffer.alloc(side * side * 3)
function field(x, y, n, m, seed) {
  const u = x * n,
    v = y * m
  const i = Math.floor(u),
    j = Math.floor(v)
  const a = smooth(0, 1, u - i),
    b = smooth(0, 1, v - j)
  const get = (dx, dy) => hash((i + dx) & (n - 1), (j + dy) & (m - 1), seed)
  return mix(mix(get(0, 0), get(1, 0), a), mix(get(0, 1), get(1, 1), a), b) - 0.5
}
function fracture(x, y, n, m, seed) {
  const r = Math.abs(2 * field(x, y, n, m, seed))
  return (1 - r) ** 3
}
for (let j = 0; j < side; j++)
  for (let i = 0; i < side; i++) {
    const x = i / side,
      y = j / side,
      p = at(i, j)
    const shift = field(x, y, 4, 4, 7631) * 0.068 + field(x, y, 16, 8, 12) * 0.017
    const twist = field(x, y, 64, 32, 201) * 0.0041 + field(x, y, 128, 128, 541) * 0.002
    const u = x + shift + twist
    const v = y + field(x, y, 4, 4, 45) * 0.026 + field(x, y, 16, 32, 321) * 0.006 + twist
    let h = 0,
      c = 0,
      fall = 1
    // The drainage is tall and narrow at long wavelengths. Smaller
    // fractures grow progressively less directional, then break into chips.
    for (let k = 0; k < 6; k++) {
      const n = 8 << k,
        m = [2, 4, 16, 32, 64, 256][k]
      const g = field(u, v, n, m, 785 + k)
      const r = fracture(u, v, n, m, 1507 + k)
      h += fall * (g * 4.3 - r * 3.56)
      c += 0.052 * (0.37 - r) + g * 0.046
      fall *= 0.486
    }
    const seam = fracture(u, v, 8, 64, 1488)
    const steps = field(u, v, 16, 128, 917)
    const band = fracture(u, v, 64, 256, 7194)
    const weather = 0.67 + field(x, y, 8, 8, 568)
    h += (steps * 0.38 - seam * 0.29 - band * 0.12) * weather
    c += (0.056 * (0.4 - seam) + 0.071 * steps + 0.034 * (0.42 - band)) * weather
    relief[p] = h
    value[p] = c
  }

let avg = 0
for (const v of value) avg += v / value.length
function byte(v) {
  return Math.round(255 * clamp(v))
}
for (let j = 0; j < side; j++)
  for (let i = 0; i < side; i++) {
    const p = at(i, j)
    const x = relief[at(i - 1, j)] - relief[at(i + 1, j)]
    const y = relief[at(i, j - 1)] - relief[at(i, j + 1)]
    const norm = 1 / Math.hypot(x, y, 2 * step)
    result[3 * p] = byte(0.5 + 0.5 * x * norm)
    result[3 * p + 1] = byte(0.5 - 0.5 * y * norm)
    result[3 * p + 2] = byte(0.4667 + value[p] - avg)
  }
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
  { input: result, maxBuffer: 8388608 },
)
await writeFile('assets/tundra/fluting.jpg', jpg)
console.log('fluting.jpg', jpg.length, createHash('sha256').update(jpg).digest('hex'))
