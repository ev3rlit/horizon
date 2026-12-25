// The 99th percentile alone misses isolated bright changes. Count pixels
// where *any* channel differs. Keep the location of the first peak.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { sha, json } from '../scripts/sequence/store.mjs'
import { compare } from '../../../tests/pixels.mjs'
const out = process.env.OUT ?? 'artifacts/crossing'
const folder = join(out, 'origins')
const { world, crossings } = JSON.parse(await readFile(join(folder, 'results.json'), 'utf8'))
const seams = []
assert.equal(crossings.length, 4)
for (const [i, c] of crossings.entries()) {
  const name = (suffix) => join(folder, 'edge-' + (i + 1) + '-' + suffix + '.png')
  const files = await Promise.all(['a', 'b', 'return'].map((s) => readFile(name(s))))
  assert.deepEqual(files.map(sha), c.seam)
  assert.deepEqual(compare(files[0], files[1]), c.fixed)
  assert.deepEqual(compare(files[0], files[2]), c.reset)
  const [a, b] = files.slice(0, 2).map((bytes) => PNG.sync.read(bytes))
  const n = a.width * a.height
  const histogram = new Uint32Array(256)
  let peak = -1,
    position
  for (let p = 0; p < n; p++) {
    let delta = 0
    for (let ch = 0; ch < 3; ch++) {
      const k = 4 * p + ch
      delta = Math.max(delta, Math.abs(a.data[k] - b.data[k]))
    }
    histogram[delta]++
    if (delta > peak) {
      peak = delta
      position = [p % a.width, Math.floor(p / a.width)]
    }
  }
  assert.equal(peak, c.fixed.max)
  const count = (from) => histogram.slice(from).reduce((a, b) => a + b, 0)
  assert.equal(count(0), n)
  const row = {
    frame: c.frame,
    pixels: n,
    changed: count(1),
    atLeastFour: count(4),
    atLeastSixteen: count(16),
    peak,
    position,
  }
  console.log(row.frame, row.changed, row.atLeastFour, row.atLeastSixteen, row.peak)
  seams.push(row)
}
await writeFile(join(out, 'seams.json'), json({ world, seams }))
