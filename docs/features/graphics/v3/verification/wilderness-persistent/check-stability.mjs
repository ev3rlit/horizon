// Independently audit both 16-frame sequences. With local PNG directories
// also derive all 15 per-frame histograms from the original RGB samples.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { PNG } from 'pngjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const dirs = process.argv.slice(2)
if (dirs.length) assert.equal(dirs.length, 2, 'Provide both the 03 and 04 PNG directories')
const paths = dirs.length ? dirs : [join(here, 'original'), join(here, 'current')]
function summarize(rows, size) {
  assert.equal(rows.length, 15)
  const bins = new Float64Array(256)
  let sum = 0,
    changes = 0
  for (const row of rows) {
    let samples = 0
    for (const [key, n] of Object.entries(row)) {
      const k = Number(key)
      assert.ok(Number.isInteger(k) && k >= 0 && k <= 255 && String(k) === key)
      assert.ok(Number.isSafeInteger(n) && n > 0)
      samples += n
      bins[k] += n
      sum += n * k
      if (k > 3) changes += n
    }
    assert.equal(samples, size)
  }
  const count = size * 15
  const q = (p) => {
    if (!count) return null
    let n = 0
    for (let i = 0; i < 256; i++) if ((n += bins[i]) >= Math.ceil(p * count)) return i
    throw Error('incomplete CDF')
  }
  return { p95: q(0.95), p99: q(0.99), peak: q(1), sum, changes }
}

function checkPixels(path, s, original) {
  const bytes = readFileSync(path)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), s.sha256)
  const { width: w, height: h, data } = PNG.sync.read(bytes)
  assert.deepEqual([w, h], [s.width, s.height * 16])
  const stride = w * s.height
  const luminance = (offset) => {
    const i = 4 * offset
    return (54 * data[i] + 183 * data[i + 1] + 19 * data[i + 2] + 128) >>> 8
  }
  const all = Array.from({ length: 15 }, () => ({}))
  const boundary = Array.from({ length: 15 }, () => ({}))
  const spatial = new Uint32Array(256)
  let edges = 0,
    span = 0,
    total = 0
  const brightness = new Uint8Array(16)
  for (let y = 1; y < s.height - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let edge = false,
        lo = 255,
        hi = 0
      for (let t = 0; t < 16; t++) {
        const i = x + w * y + t * stride
        const l = (brightness[t] = luminance(i))
        if (l < lo) lo = l
        if (l > hi) hi = l
        total += l
        const contrast = Math.max(
          Math.abs(luminance(i - w) - luminance(i + w)),
          Math.abs(luminance(i - 1) - luminance(i + 1)),
        )
        spatial[contrast]++
        if (contrast >= 32) edge = true
      }
      if (edge) edges++
      if (hi - lo > span) span = hi - lo
      for (let t = 0; t < 15; t++) {
        const delta = Math.abs(brightness[t] - brightness[t + 1])
        all[t][delta] = (all[t][delta] ?? 0) + 1
        if (edge) boundary[t][delta] = (boundary[t][delta] ?? 0) + 1
      }
    }
  }
  // The original capture only stored adjacent changes, not min/max
  // across the sequence. Validate its full adjacent histograms below.
  if (!original || s.maxSpan !== undefined) assert.equal(span, s.maxSpan)
  const samples = (w - 2) * (s.height - 2) * 16
  assert.equal(total / samples, s.mean)
  let left = Math.ceil(samples * 0.99)
  assert.equal(
    spatial.findIndex((n) => (left -= n) <= 0),
    s.spatialP99,
  )
  assert.equal(edges, s.edges)
  assert.deepEqual(all, s.all)
  assert.deepEqual(boundary, s.boundary)
}

const versions = [new Set(), new Set()]
for (const api of ['webgpu', 'webgl2'])
  for (const h of [1080, 2160]) {
    const shots = paths.map((path) =>
      JSON.parse(readFileSync(join(path, 'stability-' + api + '-' + h + '.json'), 'utf8')),
    )
    assert.deepEqual(shots[0].regions, shots[1].regions)
    assert.deepEqual(Object.keys(shots[0].regions), ['sky', 'ridge', 'canopy', 'grass'])
    const position = shots[0].measurements[0].frames[0].pose
    for (const [version, { hardware, regions, measurements }] of shots.entries()) {
      versions[version].add(hardware.bundle)
      assert.deepEqual(
        [hardware.size, hardware.api, hardware.reach, hardware.trees],
        [[(h * 16) / 9, h], api, 2, 101023],
      )
      assert.ok(
        !hardware.renderer.isFallbackAdapter &&
          !/swiftshader|llvmpipe/i.test(JSON.stringify(hardware.renderer)),
      )
      assert.deepEqual(
        measurements.map((m) => m.wind),
        [false, true],
      )
      for (const { frames, scores, wind } of measurements) {
        assert.equal(frames.length, 16)
        for (const [i, row] of frames.entries()) {
          assert.equal(row.frame, frames[0].frame + i)
          assert.equal(row.submission, frames[0].submission + i)
          assert.deepEqual(row.pose, position)
          assert.ok(row.paused === false && row.wind === wind && (!i || row.time > frames[i - 1].time))
        }
        for (const [name, [, , width, height]] of Object.entries(regions)) {
          const s = scores[name]
          assert.deepEqual([s.width, s.height], [(width * h) / 1080, (height * h) / 1080])
          const size = (s.width - 2) * (s.height - 2)
          const all = summarize(s.all, size),
            edge = summarize(s.boundary, s.edges)
          assert.deepEqual(
            [all.p95, all.p99, all.peak, edge.p95, edge.p99],
            [s.p95, s.p99, s.peak, s.edgeP95, s.edgeP99],
          )
          assert.equal(all.sum / size / 15, s.meanAbsStep)
          assert.equal(all.changes / size / 15, s.over3)
          if (dirs.length)
            checkPixels(
              join(paths[version], [api, h, wind ? 'wind' : 'still', name].join('-') + '.png'),
              s,
              version === 0,
            )
        }
        assert.ok(scores.canopy.edges > 400 && scores.ridge.edges > 100)
        console.log(
          api,
          h,
          version ? '04' : '03',
          wind ? 'wind' : 'still',
          'sky p95',
          scores.sky.p95,
          'edge p95 (ridge, crown)',
          scores.ridge.edgeP95,
          scores.canopy.edgeP95,
          'grass p95',
          scores.grass.p95,
          'crown contrast p99',
          scores.canopy.spatialP99,
        )
        if (version && !wind) assert.ok(scores.canopy.edgeP95 <= 1)
      }
    }
  }
assert.deepEqual([...versions[0]], ['index-26WwJPgJ.js'])
assert.equal(versions[1].size, 1)
assert.ok(!versions[1].has('index-26WwJPgJ.js'))
console.log(
  'Verified',
  ...versions[0],
  ...versions[1],
  dirs.length ? 'from native pixels' : 'from archived histograms',
)
