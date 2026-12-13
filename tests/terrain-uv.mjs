// Numerical check for orientation flips in the broad ground texture.
// Evaluate the exact sampled mesh and linear wrapping noise at mip 0.
// Screen derivatives, trilinear mip filtering, light and visibility are
// deliberately out of scope. U,V below are before plane() negates V.
import { parseWorld, surfaceAt } from 'astra-engine/core'
import { compileExample } from '../examples/compile.mjs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const out = process.env.OUT ?? 'artifacts/terrain-uv'
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const cells = 256
const step = 0.375
const delta = 0.025
const report = {
  side: cells * step,
  cells,
  step,
  delta,
  noiseMip: 0,
  source: hash(await readFile('src/three/ranges.ts')),
  worlds: [],
}
function field(bytes) {
  assert.equal(bytes.length, 512 * 512 * 4)
  const pixel = (x, y, c) => bytes[4 * ((x & 511) + 512 * (y & 511)) + c]
  return (x, y, c = 0) => {
    const u = x * 512 - 0.5,
      v = y * 512 - 0.5
    const l = Math.floor(u),
      b = Math.floor(v)
    const a = u - l,
      t = v - b
    return (
      ((1 - t) * ((1 - a) * pixel(l, b, c) + a * pixel(l + 1, b, c)) +
        t * ((1 - a) * pixel(l, b + 1, c) + a * pixel(l + 1, b + 1, c))) /
      255
    )
  }
}
const sample = (input) => {
  const a = input.toSorted((x, y) => x - y)
  const n = a.length
  const q = (v) => +a[Math.ceil(n * v) - 1].toFixed(6)
  const folded = a.filter((x) => x <= 0).length
  return {
    n,
    folded,
    percent: +((folded * 100) / n).toFixed(4),
    p01: q(0.01),
    p50: q(0.5),
    p99: q(0.99),
  }
}
for (const id of ['06-skye', '07-wadi-rum']) {
  const src = await readFile('worlds/' + id + '.json', 'utf8')
  const w = parseWorld(src)
  const { terrain, noise } = await compileExample(w)
  const [cx, , cz] = w.bookmarks[0].eye
  const map = field(noise)
  const desert = w.terrain.elevation.biome === 'sandstone'
  // Express coordinates in metres by dividing by the tile frequency.
  // Identity has determinant 1 in this frame, regardless of tile size.
  const oldSize = 1 / (desert ? 0.012 : 0.022),
    newSize = 1 / (desert ? 0.0211 : 0.031)
  function uv(x, z) {
    const y = surfaceAt(terrain, x, z)
    const u = x + y * 0.09,
      v = z - y * 0.17
    const grid = (ch) => map(u * 0.00038, v * 0.00038, ch) - 0.5
    const region = grid(0)
    const drift = (region + 0.5) * 0.27
    const patch = map(u * 0.0039 + drift, v * 0.0039 + drift) - 0.5
    const detail = map(u * 0.043, v * 0.043) - 0.5
    return [
      x + patch * 0.13 * oldSize,
      z + detail * 0.13 * oldSize,
      x + (grid(1) * 0.091 + patch * 0.113) * newSize,
      z + (grid(2) * 0.091 + region * 0.113) * newSize,
    ]
  }
  const former = [],
    current = []
  for (let j = 0; j < cells; j++)
    for (let i = 0; i < cells; i++) {
      const x = cx + (i + 0.5 - cells / 2) * step,
        z = cz + (j + 0.5 - cells / 2) * step
      const west = uv(x - delta, z),
        east = uv(x + delta, z)
      const north = uv(x, z - delta),
        south = uv(x, z + delta)
      const det = (k) =>
        ((east[k] - west[k]) * (south[k + 1] - north[k + 1]) -
          (east[k + 1] - west[k + 1]) * (south[k] - north[k])) /
        (4 * delta ** 2)
      former.push(det(0))
      current.push(det(2))
    }
  const row = {
    id,
    source: hash(src),
    center: [cx, cz],
    former: sample(former),
    current: sample(current),
  }
  console.log(row)
  assert.ok(row.current.folded < row.former.folded)
  report.worlds.push(row)
}
await mkdir(out, { recursive: true })
await writeFile(out + '/results.json', JSON.stringify(report, null, 2) + '\n')
