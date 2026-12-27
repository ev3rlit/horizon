// Complement the fixed linear patch with the error distribution of every
// output channel. This is a post-hoc diagnostic, not a new performance trial.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'
import { PNG } from 'pngjs'
import { sha } from '../verify/records.mjs'
import { readFrame } from '../verify/rgb.mjs'
import { rgb } from './pixels.mjs'

const dir = 'docs/features/graphics/v1/measurements/recovery/'
const read = (key) => JSON.parse(gunzipSync(readFileSync(dir + key + '.json.gz')))
const channels = 320 * 180 * 3
const apis = ['webgpu', 'webgl2']
const name = 'floor-rgb'
const phases = ['initial', 'advance', 'brake', 'reverse', 'finish']
const group = (seq) => phases[seq < 72 ? 0 : seq < 104 ? 1 : seq < 120 ? 2 : seq < 152 ? 3 : 4]
const modes = ['spatial', 'history', 'limited']
const empty = () => Array(256).fill(0)
function sources(api) {
  const base = read('approach-' + api).records
  const limit = read('limited-' + api)
  return {
    rows: [base.full, base.coarse, base.reprojected, limit.records.reprojected],
    changes: limit.changes,
  }
}
function bins(ref, values) {
  assert.equal(ref.length, channels)
  assert.equal(values.length, channels)
  const dist = empty()
  for (let i = 0; i < channels; i++) dist[Math.abs(values[i] - ref[i])]++
  return dist
}
export function corrected(a, changes) {
  const b = a.slice()
  assert.equal(changes.length % 4, 0)
  let previous = -1
  for (let i = 0; i < changes.length; i += 4) {
    const [offset, r, x, y] = changes.slice(i, i + 4)
    assert(Number.isInteger(offset) && offset > previous && offset < channels)
    previous = offset
    assert([r, x, y].every((v) => Number.isInteger(v) && v >= 0 && v < 256))
    assert(x !== y)
    assert(--b[Math.abs(x - r)] >= 0)
    b[Math.abs(y - r)]++
  }
  return b
}
export function describe(dist) {
  assert.equal(dist.length, 256)
  assert(dist.every((v) => Number.isInteger(v) && v >= 0))
  const n = dist.reduce((a, b) => a + b)
  assert(n > 0)
  const rank = (p) => {
    let count = 0
    return dist.findIndex((v) => (count += v) * 100 >= n * p)
  }
  const mean = dist.reduce((sum, v, i) => sum + v * i, 0) / n
  const over8 = dist.slice(9).reduce((a, b) => a + b)
  return { n, mean, p95: rank(95), p99: rank(99), max: rank(100), over8 }
}
const span = (seq) => seq >= 48 && seq < 168
async function collect(api) {
  const { rows, changes } = sources(api)
  const out = []
  for (let seq = 48; seq < 168; seq++) {
    const frames = []
    for (const [i, s] of rows.entries()) {
      const version = i === 3 ? 'limited' : 'approach'
      const path = [
        'artifacts/graphics-v1-04',
        s.driver,
        'validation',
        api,
        version,
        s.data.mode + '.json.frames',
        seq + '.gz',
      ].join('/')
      frames.push(await readFrame(path, channels, s.data.rows[seq].digest))
    }
    const [ref, coarse, before, after] = frames
    const codes = []
    for (let i = 0; i < channels; i++)
      if (before[i] !== after[i]) codes.push(i, ref[i], before[i], after[i])
    assert.deepEqual(codes, changes[seq - 48])
    const history = bins(ref, before)
    assert.deepEqual(corrected(history, codes), bins(ref, after))
    out.push({ seq, digests: frames.map(sha), spatial: bins(ref, coarse), history })
  }
  return out
}
function preserved(digest) {
  const file = PNG.sync.read(readFileSync(dir + 'frames/' + digest + '.png'))
  assert.deepEqual([file.width, file.height], [320, 180])
  const pixels = rgb(file.data, 320, 180)
  assert.equal(sha(pixels), digest)
  return pixels
}
export function inspectRGB(api, data = read(name)[api]) {
  const { rows, changes } = sources(api)
  const dist = Object.fromEntries(
    [...phases, 'moving', 'all'].map((p) => [p, Object.fromEntries(modes.map((v) => [v, empty()]))]),
  )
  assert.equal(data.length, 120)
  for (const [i, row] of data.entries()) {
    const { seq, digests, spatial, history } = row
    assert.equal(seq, 48 + i)
    assert(span(seq))
    assert.deepEqual(
      digests,
      rows.map((v) => v.data.rows[seq].digest),
    )
    const values = { spatial, history, limited: corrected(history, changes[i]) }
    if ([96, 99, 120].includes(seq)) {
      const [ref, ...views] = digests.map(preserved)
      for (const [j, v] of views.entries()) assert.deepEqual(bins(ref, v), values[modes[j]])
    }
    for (const m of modes) {
      const bins = values[m]
      assert.equal(describe(bins).n, channels)
      const phase = group(seq)
      const targets = [phase, 'all']
      if (['advance', 'reverse'].includes(phase)) targets.push('moving')
      for (const target of targets) for (let k = 0; k < 256; k++) dist[target][m][k] += bins[k]
    }
  }
  return Object.fromEntries(
    Object.entries(dist).map(([p, v]) => [p, Object.fromEntries(modes.map((m) => [m, describe(v[m])]))]),
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const archive = process.argv.includes('--archive')
  const local = archive || process.argv.includes('--local')
  const data = local ? {} : read(name)
  const result = {}
  for (const api of apis) {
    if (local) data[api] = await collect(api)
    result[api] = inspectRGB(api, data[api])
  }
  if (archive)
    writeFileSync(dir + name + '.json.gz', gzipSync(JSON.stringify(data), { level: 9 }), { flag: 'wx' })
  if (local) assert.deepEqual(data, read(name))
  console.log(JSON.stringify(result, null, 2))
}
