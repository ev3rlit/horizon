// Estimate the fraction of primary rays that never touch the mist layer.
// A CPU survey over visible RTIN geometry, not a fragment invocation count.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { cameraAt, fps, parseWorld } from 'everlight-engine/core'
import { compileExample } from '../../examples/compile.mjs'
import { camera, terrainRay } from './geometry.mjs'

const out = process.env.OUT ?? 'artifacts/mist-rays'
const sample = process.argv[2] ?? 'artifacts/mist-work/results.json'
const bytes = await readFile(sample)
const hash = (b) => createHash('sha256').update(b).digest('hex')
const source = JSON.parse(bytes)
const { samples, options } = source
assert.equal(options.width * 5, options.height * 12)
assert.deepEqual(
  samples,
  Array.from({ length: 8 }, (_, i) => i * 90),
)
assert.equal(source.worlds.length, 3)
const report = { input: hash(bytes), frames: samples, worlds: [] }
const width = 480,
  height = 200,
  gutter = 4
const chart = new PNG({ width: 2 * width + gutter, height: 3 * height + 2 * gutter })
chart.data.fill(255)
const columns = [0, 540]

function survey(hit, pose, mist, w, h, paint) {
  const c = camera(pose, w, h)
  let miss = 0,
    ground = 0,
    groundMiss = 0
  const low = mist.height - mist.radius,
    high = mist.height + mist.radius
  assert.ok(low < high && mist.density > 0)
  // The same open interval is obtained by integrating the triangular
  // vertical profile. A ray tangent to its boundary has zero mass.
  const cumulative = (y) => {
    const x = Math.max(-1, Math.min(1, (y - mist.height) / mist.radius))
    return x * (2 - Math.abs(x))
  }
  const start = c.eye.y,
    startMass = cumulative(start)
  const inside = start > low && start < high
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const ray = c.direction(x + 0.5, y + 0.5)
      const point = hit(c.eye, ray)
      const end = point ? point.y : start + 24000 * ray.y
      const outside = Math.max(start, end) <= low || Math.min(start, end) >= high
      if (Math.abs(start - end) > 1e-8) assert.equal(outside, cumulative(end) === startMass)
      if (outside) miss++
      if (point) {
        ground++
        if (outside) groundMiss++
      }
      if (paint) {
        // Two hues identify support. Within a hue, only depth changes.
        const d = point ? Math.exp(-point.distanceTo(c.eye) / 2000) : 0
        const tone = outside
          ? [59 - 44 * d, 90 - 54 * d, 110 - 54 * d]
          : [253 - 45 * d, 233 - 85 * d, 175 - 105 * d]
        paint(x, y, tone)
      }
    }
  if (inside) assert.equal(miss, 0)
  return { w, h, ground, groundMiss, miss, percent: (100 * miss) / (w * h) }
}

for (const [row, record] of source.worlds.entries()) {
  assert.match(record.id, /^[a-z0-9-]+$/)
  const doc = await readFile('examples/studio/worlds/' + record.id + '.json')
  assert.equal(hash(doc), record.sha256)
  const world = parseWorld(doc.toString('utf8'))
  const { mist } = world.environment
  const { terrain } = await compileExample(world)
  const hit = terrainRay(terrain)
  const shots = []
  for (const frame of samples) {
    const pose = cameraAt(world.camera, frame / fps)
    const col = columns.indexOf(frame)
    const plot =
      col === -1
        ? null
        : (x, y, tone) => {
            const offset = 4 * (x + col * (width + gutter) + (y + row * (height + gutter)) * chart.width)
            for (let k = 0; k < 3; k++) chart.data[offset + k] = Math.round(tone[k])
          }
    const coarse = survey(hit, pose, mist, width / 2, height / 2)
    const fine = survey(hit, pose, mist, width, height, plot)
    shots.push({ frame, eye: pose.eye, coarse, fine })
  }
  console.log(
    record.id,
    shots.map((s) => s.fine.percent.toFixed(2)),
  )
  report.worlds.push({ id: record.id, sha256: record.sha256, mist, shots })
}
const figure = PNG.sync.write(chart)
report.plot = { columns, sha256: hash(figure) }
await mkdir(out, { recursive: true })
await writeFile(join(out, 'sections.png'), figure)
await writeFile(join(out, 'results.json'), JSON.stringify(report, null, 2) + '\n')
