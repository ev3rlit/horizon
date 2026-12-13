// Corroborate a subset of the projected positions using only the pixels in
// two lossless frames. The second camera and depth never guide the search.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { hash, trackShots } from '../scripts/motion/tracks.mjs'

const radius = 12,
  side = radius * 2 + 1,
  samples = side ** 2
const reachX = 128,
  reachY = 64,
  separation = 5

function search(a, b, width, height, x, y) {
  assert.equal(a.length, width * height)
  assert.equal(b.length, a.length)
  const x0 = Math.max(-reachX, radius - x)
  const y0 = Math.max(-reachY, radius - y)
  const x1 = Math.min(reachX, width - radius - 1 - x)
  const y1 = Math.min(reachY, height - radius - 1 - y)
  assert.ok(x0 < 0 && x1 > 0 && y0 < 0 && y1 > 0)
  const left = new Float64Array(samples)
  const offset = (y - radius) * width + (x - radius)
  let sum = 0
  for (let v = 0, n = 0; v < side; v++)
    for (let u = 0; u < side; u++) sum += left[n++] = a[offset + v * width + u]
  let energy = 0
  for (let i = 0; i < samples; i++) {
    left[i] -= sum / samples
    energy += left[i] ** 2
  }
  if (energy < 1e-8) return null
  const scores = new Float64Array((x1 - x0 + 1) * (y1 - y0 + 1))
  let best = -Infinity,
    dx,
    dy,
    contrast
  for (let j = y0, k = 0; j <= y1; j++)
    for (let i = x0; i <= x1; i++) {
      const base = offset + j * width + i
      let s = 0,
        squares = 0,
        cross = 0
      for (let v = 0, n = 0; v < side; v++) {
        const start = base + v * width
        for (let u = 0; u < side; u++) {
          const value = b[start + u]
          s += value
          squares += value * value
          cross += left[n++] * value
        }
      }
      const norm = squares - (s * s) / samples
      // The mean of the second patch cancels as sum(left) is zero.
      const score = norm > 1e-8 ? cross / Math.sqrt(energy * norm) : -Infinity
      scores[k++] = score
      if (score > best) {
        best = score
        dx = i
        dy = j
        contrast = Math.sqrt(norm / samples)
      }
    }
  if (!Number.isFinite(best)) return null
  let runner = -Infinity
  for (let j = y0, k = 0; j <= y1; j++)
    for (let i = x0; i <= x1; i++, k++)
      if ((i - dx) ** 2 + (j - dy) ** 2 >= separation ** 2) runner = Math.max(runner, scores[k])
  return {
    displacement: [dx, dy],
    sigma: [Math.sqrt(energy / samples), contrast],
    correlation: best,
    margin: Number.isFinite(runner) ? best - runner : 0,
    edge: dx === x0 || dx === x1 || dy === y0 || dy === y1,
  }
}
function quality(p) {
  return !!p && !p.edge && Math.min(...p.sigma) >= 2 && p.correlation >= 0.8 && p.margin >= 0.05
}
function controls() {
  // A known translation, a positive change of contrast and brightness,
  // two identical matches, and patches with no texture.
  const w = 128,
    h = 86,
    x = 60,
    y = 44
  const a = new Float32Array(w * h),
    b = new Float32Array(w * h)
  const stamp = (dx, dy) => {
    for (let v = y - radius; v <= y + radius; v++)
      for (let u = x - radius; u <= x + radius; u++) b[(v + dy) * w + u + dx] = 28 + a[v * w + u] * 0.75
  }
  const test = () => search(a, b, w, h, x, y)
  assert.equal(test(), null)
  for (let i = 0; i < a.length; i++) a[i] = Math.imul((i * 31) ^ (i >>> 2), 2654435761) >>> 24
  assert.equal(test(), null)
  stamp(22, -19)
  const hit = test()
  assert.deepEqual(hit.displacement, [22, -19])
  assert.ok(quality(hit) && Math.abs(1 - hit.correlation) < 1e-10)
  stamp(-31, 13)
  assert.ok(!quality(test()) && test().margin < 1e-10)
  console.log('Image tracking controls passed')
}

async function measure() {
  const root = process.env.INPUT ?? 'artifacts'
  const out = process.env.OUT ?? 'artifacts/motion'
  const { shots, count, width, height, fps } = await trackShots()
  const info = JSON.parse(await readFile(join(out, 'results.json'), 'utf8'))
  const frames = [],
    pairs = []
  const interval = fps / 2
  async function frame(index) {
    const name = String(index).padStart(4, '0') + '.png'
    const bytes = await readFile(join(root, 'terrain-reel', name))
    frames.push({ index, sha256: hash(bytes) })
    const png = PNG.sync.read(bytes)
    assert.deepEqual([png.width, png.height], [width, height])
    const data = new Float32Array(width * height)
    for (let i = 0, j = 0; i < data.length; i++, j += 4)
      data[i] = 0.2126 * png.data[j] + 0.7152 * png.data[j + 1] + 0.0722 * png.data[j + 2]
    return data
  }
  for (const [k, shot] of shots.entries()) {
    const { id, first } = shot
    assert.equal(info.shots[k].sha256, shot.sha256)
    assert.deepEqual(info.shots[k].points, shot.points)
    let a = await frame(k * count)
    for (let i = 0; i < count - 1; i += interval) {
      const j = Math.min(count - 1, i + interval)
      const b = await frame(k * count + j)
      for (const [p, { xy }] of shot.frames[i].pins.entries()) {
        const pixel = xy.map(Math.floor)
        const match = search(a, b, width, height, ...pixel)
        const expected = shot.frames[j].pins[p].xy.map((v, n) => v - xy[n])
        const residual = match ? Math.hypot(...expected.map((v, n) => match.displacement[n] - v)) : null
        pairs.push({
          id,
          from: first + i,
          to: first + j,
          point: 'ABC'[p],
          pixel,
          match,
          selected: quality(match),
          expected,
          residual,
        })
      }
      a = b
    }
  }
  assert.equal(pairs.length, 96)
  assert.equal(frames.length, 36)
  const stats = (rows) => {
    const sorted = rows
      .filter((p) => p.selected)
      .map((p) => p.residual)
      .sort((a, b) => a - b)
    const quantile = (p) => sorted[Math.ceil(sorted.length * p) - 1] ?? null
    return {
      pairs: rows.length,
      selected: sorted.length,
      withinTwo: sorted.filter((v) => v <= 2).length,
      p50: quantile(0.5),
      p95: quantile(0.95),
      max: quantile(1),
    }
  }
  const totals = stats(pairs)
  const byPoint = [...'ABC'].map((point) => ({
    point,
    ...stats(pairs.filter((p) => p.point === point)),
  }))
  const report = { width, height, fps, side, reachX, reachY, separation, totals, byPoint, frames, pairs }
  const fixed = (_k, v) => (typeof v === 'number' ? Number(v.toFixed(6)) : v)
  await writeFile(join(out, 'image-checks.json'), JSON.stringify(report, fixed, 2) + '\n')
  console.log(JSON.stringify({ totals, byPoint }, fixed))
}
controls()
if (!process.argv.includes('--controls')) await measure()
