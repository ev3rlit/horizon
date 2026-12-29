// Cross-check the visible step without relying on the document digest. The fixed side
// lens shows the entire moving rear assembly in this region. Derive visual references
// solely from the six baseline runs of the same API, using the middle of each window.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { root, shot } from './common.mjs'
const film = readFileSync(root + '/frames.jsonl', 'utf8')
  .trim()
  .split('\n')
  .map(JSON.parse)
const size = 192 * 112
function load(row) {
  const path = 'artifacts/live/04/' + row.tag + '/' + row.name + '/frames/'
  const records = JSON.parse(readFileSync(path + 'frames.json')).sort((a, b) => a.time - b.time)
  const data = JSON.parse(readFileSync(root + '/' + row.tag + '/' + row.name + '.json'))
  const windows = row.first.map((first, i) => {
    const last = row.indexes[i]
    const middle = Math.ceil((first + last) / 2)
    const second = records.findIndex(
      (frame, j) =>
        j >= first &&
        frame.time * 1000 - data.clock.timeOrigin - data.rows[i].times.visible >= 2000 / data.clock.hz,
    )
    assert(second > first && second <= last)
    return [first, second, middle, last]
  })
  assert(records[0].time * 1000 - data.clock.timeOrigin < data.rows[0].times.submitted)
  const selected = Array.from(new Set([0, ...windows.flat()]))
  const bytes = Buffer.concat(selected.map((i) => readFileSync(path + records[i].file)))
  const output = execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-threads',
      '1',
      '-filter_threads',
      '1',
      '-f',
      'image2pipe',
      '-c:v',
      'mjpeg',
      '-i',
      'pipe:0',
      '-vf',
      'crop=768:448:240:360,scale=192:112:flags=area',
      '-pix_fmt',
      'gray',
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    { input: bytes, maxBuffer: 8 * 1024 * 1024 },
  )
  assert.equal(output.length, selected.length * size)
  const pixels = new Map(selected.map((id, i) => [id, output.subarray(i * size, (i + 1) * size)]))
  return { empty: pixels.get(0), windows: windows.map((ids) => ids.map((k) => pixels.get(k))) }
}
function median(samples) {
  const out = Buffer.alloc(size)
  const sorted = new Uint8Array(6)
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < 6; j++) sorted[j] = samples[j][i]
    sorted.sort()
    out[i] = Math.round((sorted[2] + sorted[3]) / 2)
  }
  return out
}
function distance(a, b) {
  let value = 0
  for (let i = 0; i < size; i++) value += Math.abs(a[i] - b[i])
  return value / size
}
for (const api of ['webgpu', 'webgl2']) {
  const rows = film.filter((r) => r.name.startsWith(api + '-'))
  const baseline = rows.filter((r) => r.tag === 'baseline').map(load)
  assert.equal(baseline.length, 6)
  const reference = baseline[0].windows.map((_, i) => median(baseline.map((run) => run.windows[i][2])))
  reference.push(median(baseline.map((run) => run.empty)))
  for (const row of rows) {
    const { windows: images } =
      row.tag === 'baseline' ? baseline[Number(row.name.split('-')[1]) - 1] : load(row)
    const result = { tag: row.tag, name: row.name }
    for (const [slot, key] of ['first', 'twoIntervals', 'middle', 'last'].entries()) {
      const misses = []
      let margin = Infinity
      for (let i = 0; i < images.length; i++) {
        const d = reference.map((target) => distance(images[i][slot], target))
        const best = d.indexOf(Math.min(...d))
        const other = Math.min(...d.filter((_, j) => i !== j))
        margin = Math.min(margin, other - d[i])
        if (best !== i) misses.push([i, best === 35 ? null : best, shot(d[i]), shot(other)])
      }
      result[key] = { matches: 35 - misses.length, misses, margin: shot(margin) }
    }
    console.log(JSON.stringify(result))
  }
}
