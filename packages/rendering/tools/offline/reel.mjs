// Check an actual review export. Decoded frame hashes are independent of the production manifest.
// node --import tsx packages/rendering/tools/offline/reel.mjs <sequence/view> <evidence-directory>
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { verify } from '@everlight/cinematic-production/node'
import { digest as identity } from 'everlight-engine/cinematic/data'
import { checkReview } from '../../../../examples/rendering/spatial-scan/review.ts'
import { read, digest } from './metrics.mjs'

const [dir, out] = process.argv.slice(2)
const load = (file) => JSON.parse(readFileSync(file, 'utf8'))
const { clip, views } = read('shots')
const path = join(dir, 'result.json')
const checked = await verify(path)
assert(checked.ok, 'Manifest, audio or image corruption')
const {
  job: { destination: _, ...job },
  key,
  receipts,
  audio,
  video,
} = load(path)
const { view, width, height, inputs } = job
assert.equal(key, identity(job))
assert(['desert', 'structure'].includes(view))
assert.equal(job.api, 'cpu')
assert.equal(job.mux, true)
assert.equal(job.auxiliary, false)
assert.deepEqual(job.frameRange, [0, clip.count])
assert.equal(job.samples, 1)
assert.deepEqual([width, height], views[Number(view === 'desert')].size)
const pixels = width * height
const counts = digest(new Uint8Array(new Uint32Array(pixels).fill(16).buffer))
const source = identity(inputs)
const frames = []
for (let n = 0; n < clip.count; n++) {
  const stem = join(dir, 'frames', String(n).padStart(4, '0'))
  const error = checkReview(dir, source, n, view === 'desert' ? -4 : undefined)
  const { data, hash } = load(stem + '.linear.json')
  const receipt = load(stem + '.json')
  assert(error <= 1e-12)
  assert(Number.isFinite(data.maxRoundingError) && data.maxRoundingError >= 0)
  assert.equal(data.hashes.counts, counts)
  assert.deepEqual(data.samples, [{ time: n / clip.fps, weight: 1 }])
  assert.equal(receipt.start, n * 2000)
  assert.equal(receipt.key, key)
  assert.equal(identity(receipt), receipts[n])
  frames.push({ data, hash, receipt })
}
for (const field of ['key', 'png'])
  assert.equal(new Set(frames.map((f) => f.data[field])).size, clip.count)
const distinct = new Set()
let compared = 0
if (view === 'desert') {
  for (const test of load(join(out, 'rulers.json'))) {
    if (test.radius !== 64) continue
    for (const row of test.rows) {
      assert.equal(
        frames[row.n].data.key,
        row.key,
        'Ruler must belong to the published camera and sampling stream at ' + row.n,
      )
      distinct.add(row.n)
      compared++
    }
  }
  // Three rulers, six nearby frames each, at both the original radius and the restored one.
  assert.equal(compared, 36)
  assert.equal(distinct.size, 18)
}
const reel = join(dir, 'review.mkv')
const run = (tool, args) =>
  execFileSync(tool, ['-v', 'error', ...args], { maxBuffer: 4 * 1024 * 1024, timeout: 180000 })
const probe = JSON.parse(
  run('ffprobe', [
    '-show_entries',
    'stream=codec_name,r_frame_rate,width,height,sample_rate,channels:format=duration',
    '-of',
    'json',
    reel,
  ]),
)
const [image, sound] = probe.streams
assert.equal(image.codec_name, 'ffv1')
assert.equal(image.r_frame_rate, clip.fps + '/1')
assert.deepEqual([image.width, image.height], [width, height])
assert.equal(sound.codec_name, 'pcm_s16le')
assert.equal(sound.sample_rate, '48000')
assert.equal(sound.channels, 2)
assert.equal(Number(probe.format.duration), clip.periodSeconds)
const raw = run('ffmpeg', ['-nostdin', '-i', reel, '-map', '0:a:0', '-f', 's16le', '-'])
assert.equal(raw.length, clip.count * 8000)
assert(raw.equals(readFileSync(join(dir, 'audio.wav')).subarray(44)))
assert(!raw.some(Boolean))
function decode(args) {
  const text = run('ffmpeg', [
    '-nostdin',
    ...args,
    '-map',
    '0:v:0',
    '-fps_mode',
    'passthrough',
    '-pix_fmt',
    'rgb24',
    '-f',
    'framehash',
    '-hash',
    'sha256',
    '-',
  ]).toString()
  const rows = text.split('\n').filter((row) => row.startsWith('0,'))
  assert.equal(rows.length, clip.count)
  return rows.map((r, n) => {
    const [, dts, pts, duration, size, hash] = r.split(',').map((x) => x.trim())
    assert.deepEqual([dts, pts, duration, size].map(Number), [n, n, 1, 3 * pixels])
    assert.match(hash, /^[0-9a-f]{64}$/)
    return hash
  })
}
const decoded = decode(['-i', reel])
const images = decode(['-framerate', String(clip.fps), '-i', join(dir, 'frames', '%04d.png')])
decoded.forEach((hash, n) => assert.equal(hash, images[n], 'FFV1 frame ' + n))
const summary = {
  key,
  view,
  width,
  height,
  frames: frames.length,
  rulerComparisons: compared,
  distinctRulerFrames: distinct.size,
  spp: 16,
  paths: frames.length * 16 * pixels,
  pcmBytes: raw.length,
  maxPassError: Math.max(...frames.map((f) => f.data.maxPassError)),
  maxRoundingError: Math.max(...frames.map((f) => f.data.maxRoundingError)),
  ffv1MatchingRgbFrames: decoded.length,
}
writeFileSync(
  join(out, 'film-' + view + '.json'),
  JSON.stringify({ summary, job, key, audio, video, probe, decoded, frames }) + '\n',
)
console.log(summary)
