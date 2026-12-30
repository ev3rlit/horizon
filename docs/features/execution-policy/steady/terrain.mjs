// Standalone scalar terrain reference derived from ../05/crosscheck.py.
// Cache only sample coordinates and gradients shared by adjacent grid cells.
// No worker, engine, or measurement module participates in this replay.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { join, resolve } from 'node:path'
const root = resolve(process.env.STEADY_OUT ?? import.meta.dirname)
const bytes = (name) => readFileSync(join(root, name))
const { protocol } = JSON.parse(bytes('manifest.json'))
const { warm, ticks } = protocol
const { grid: n, owners } = protocol.experiments.E3.inputs
const { values } = JSON.parse(gunzipSync(bytes('outputs/E3.json.gz')))
const { floor, imul, fround } = Math

function gradients(ij, out, seed) {
  const X = imul(seed, 0x9e3779b9),
    Y = imul(seed, 0x7f4a7c15),
    Z = imul(seed, 0x94d049bb)
  const Y0 = (imul(Y, 1664525) + 1013904223) | 0
  for (let t = 0; t < ij.length; t += 2) {
    let x = (imul(X + ij[t], 1664525) + 1013904223) | 0
    let y = Y0
    let z = (imul(Z + ij[t + 1], 1664525) + 1013904223) | 0
    x = (x + imul(y, z)) | 0
    y = (y + imul(z, x)) | 0
    z = (z + imul(x, y)) | 0
    x ^= x >>> 16
    y ^= y >>> 16
    z ^= z >>> 16
    x = (x + imul(y, z)) | 0
    y = (y + imul(z, x)) | 0
    z = (z + imul(x, y)) | 0
    out[t] = (x >>> 8) / 2 ** 23 - 1
    out[t + 1] = (z >>> 8) / 2 ** 23 - 1
  }
}
function layer(size, k) {
  const [a, b, h] = [
    [1, 0, 1],
    [4, 3, 5],
    [12, 5, 13],
    [8, 15, 17],
  ][k % 4]
  const norm = Math.sqrt(1 + 0.25 + 0.25 ** 2 + 0.25 ** 3 + 0.25 ** 4)
  const spacing = size / 2 ** k
  const step = 2 ** (floor(Math.log2(1 / (spacing * h))) - 8)
  const scale = Math.round(1 / (spacing * h * step)) * step
  const t = Math.max(0, (8 / spacing - 0.3) / 0.6)
  const visibility = 1 - t * t * (3 - 2 * t)
  const weight = 0.5 ** k / norm
  const fade = (t) => t * t * t * (10 + t * (-15 + 6 * t))
  const table = new Map(),
    coords = []
  const at = new Int32Array(4 * n * n),
    u = new Float64Array(at.length),
    v = new Float64Array(at.length),
    w = new Float64Array(at.length)
  let pos = 0
  for (let z = -4 * (n - 1); z < 4 * n; z += 8)
    for (let x = -4 * (n - 1); x < 4 * n; x += 8) {
      const r = (a * x + b * z) * scale,
        s = (a * z - b * x) * scale
      const i = floor(r),
        j = floor(s),
        fx = r - i,
        fz = s - j
      const wx = fade(fx),
        wz = fade(fz)
      for (let dz = 0; dz <= 1; dz++)
        for (let dx = 0; dx <= 1; dx++) {
          const key = i + dx + ',' + (j + dz)
          if (!table.has(key)) {
            table.set(key, coords.length)
            coords.push(i + dx, j + dz)
          }
          at[pos] = table.get(key)
          u[pos] = fx - dx
          v[pos] = fz - dz
          w[pos++] = (dx ? wx : 1 - wx) * (dz ? wz : 1 - wz)
        }
    }
  assert.equal(pos, at.length)
  const ij = Int32Array.from(coords),
    g = new Float64Array(ij.length)
  return (seed, pixels) => {
    gradients(ij, g, seed + 101 * k)
    let k0 = 0
    for (let i = 0; i < pixels.length; i++) {
      let value = 0
      for (let j = 0; j < 4; j++, k0++) {
        const p = at[k0]
        value += w[k0] * (g[p] * u[k0] + g[p + 1] * v[k0])
      }
      pixels[i] += value * 1.8956 * visibility * weight
    }
  }
}
function field(size) {
  const layers = Array.from({ length: 5 }, (_, k) => layer(size, k))
  const pixels = new Float64Array(n * n)
  return (seed) => {
    pixels.fill(0)
    for (const add of layers) add(seed, pixels)
    return pixels
  }
}

const hills = field(960),
  rock = field(360)
const cache = new Map()
function expected(seed) {
  if (cache.has(seed)) return cache.get(seed)
  const a = hills(seed),
    b = rock(seed + 1)
  let sum = 0,
    lo = Infinity,
    hi = -Infinity
  for (let i = 0; i < a.length; i++) {
    const z = 60 * fround(a[i]) + 22 * fround(b[i])
    sum += z
    lo = Math.min(lo, z)
    hi = Math.max(hi, z)
  }
  const triple = [sum, lo, hi]
  cache.set(seed, triple)
  return triple
}

let cursor = 0
assert.equal(values.length, 3 * owners * (warm + ticks))
for (let j = 0; j < owners; j++)
  for (let seq = 1; seq <= warm + ticks; seq++) {
    const offset = 3 * ((seq - 1) * owners + j)
    const result = expected(10000 * j + 2 * seq)
    for (let i = 0; i < 3; i++)
      assert.equal(values[offset + i], result[i], 'owner ' + j + ' seq ' + seq + ' component ' + i)
    cursor++
  }
console.log(
  JSON.stringify(
    {
      grid: n,
      owners,
      rounds: warm + ticks,
      triples: cursor,
      uniqueSeedPairs: cache.size,
      checked: values.length,
    },
    null,
    2,
  ),
)
