// Check the encoded shot independently of the capture loop: decode every
// presentation timestamp and compare frames near both ends and the middle.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fps, parseWorld, surveyCamera } from 'astra-engine/core'
import { compileExample } from '../examples/compile.mjs'
import { fingerprint, number, sha } from '../scripts/sequence/store.mjs'
import { videoChecks } from './motion-checks.mjs'
import { measureRGB } from './pixels.mjs'

const dir = process.env.OUT ?? 'artifacts/sand-reel'
const read = (name) => readFile(join(dir, name))
const { timestamps, ff } = videoChecks(dir)
const source = await readFile('docs/shots/08-namib-wind.json', 'utf8')
const world = parseWorld(source)
const meta = JSON.parse(await read('results.json'))
const movie = 'sequence.mp4'
assert.equal(meta.world, sha(source))
assert.equal(meta.engine, await fingerprint())
assert.equal(meta.mp4.sha256, sha(await read(movie)))
const frames = world.camera.at(-1).at * fps
assert.deepEqual([meta.count, meta.distinct, timestamps(movie)], [frames, frames, frames])
assert.deepEqual([meta.settings.width, meta.settings.height, meta.settings.fps], [1920, 800, fps])
const camera = surveyCamera(world, (await compileExample(world)).terrain)
assert.ok(!camera.outside && !camera.noDirection && !camera.submerged && camera.minimum.meters > 0.6)
const manifest = createHash('sha256')
for (let i = 0; i < frames; i++) manifest.update(sha(await read('frames/' + number(i) + '.png')))
assert.equal(manifest.digest('hex'), meta.sequenceHash)
const sample = [
  0,
  Math.floor(frames / 4),
  Math.floor(frames / 2),
  Math.floor((3 * frames) / 4),
  frames - 1,
]
await mkdir(join(dir, 'decoded'), { recursive: true })
ff(
  '-i',
  movie,
  '-vf',
  'select=' +
    sample.map((i) => 'eq(n\\,' + i + ')').join('+') +
    ',scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=rgb24',
  '-fps_mode',
  'passthrough',
  '-start_number',
  '0',
  'decoded/%03d.png',
)
const decoded = []
for (const [j, frame] of sample.entries()) {
  const raw = await read('frames/' + number(frame) + '.png')
  const encoded = await read('decoded/' + String(j).padStart(3, '0') + '.png')
  const { mean, p99, sigma } = measureRGB(raw, encoded)
  assert.ok(mean < 6 && p99 <= 32 && sigma > 12, JSON.stringify({ frame, mean, p99, sigma }))
  decoded.push({ frame, mean, p99, sigma })
}
// Low-resolution luma step, not an optical-flow or perceptual flicker metric.
const gray = ff('-i', movie, '-vf', 'scale=240:100:flags=area,format=gray', '-f', 'rawvideo', 'pipe:1')
const pixels = 240 * 100
assert.equal(gray.length, frames * pixels)
let maxStep = 0,
  minStep = Infinity
for (let i = pixels; i < gray.length; i += pixels) {
  let sum = 0
  for (let k = i; k < i + pixels; k++) sum += Math.abs(gray[k] - gray[k - pixels])
  maxStep = Math.max(maxStep, sum / pixels)
  minStep = Math.min(minStep, sum / pixels)
}
assert.ok(minStep > 0 && maxStep < 12, JSON.stringify({ minStep, maxStep }))
const result = {
  world: meta.world,
  engine: meta.engine,
  sequenceHash: meta.sequenceHash,
  mp4: meta.mp4,
  frames,
  camera,
  decoded,
  minStep,
  maxStep,
}
await writeFile(join(dir, 'review.json'), JSON.stringify(result, null, 2) + '\n')
console.log(
  'Namib',
  frames,
  'frames at',
  fps,
  'Hz · minimum clearance',
  camera.minimum.meters,
  'm · luma step',
  minStep,
  maxStep,
)
