// Validate a 120 s 24 Hz sequence against the original PNGs. The frames
// adjoining rebases were also drawn independently by crossing-origin.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { number, sha, json } from '../scripts/sequence/store.mjs'
import { measureRGB, compare } from '../../../tests/pixels.mjs'

const input = process.env.INPUT ?? 'artifacts/flight'
const out = process.env.OUT ?? 'artifacts/crossing'
const dir = join(out, 'decoded')
await mkdir(dir, { recursive: true })
const read = (d, file) => readFile(join(d, file), 'utf8').then(JSON.parse)
const trajectory = await read(out, 'trajectory.json')
const origin = await read(join(out, 'origins'), 'results.json')
const movie = await read(input, 'results.json')
assert.equal(trajectory.world, movie.world)
assert.equal(origin.world, movie.world)
const { width, height, start, end, stride, fps } = movie.settings
assert.deepEqual(
  [width, height, start, end, stride, fps, movie.count, movie.distinct],
  [1920, 800, 0, 2880, 1, 24, 2880, 2880],
)
const mp4 = join(input, 'sequence.mp4')
assert.equal(sha(await readFile(mp4)), movie.mp4.sha256)
const { frames } = JSON.parse(
  execFileSync(
    'ffprobe',
    [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_frames',
      '-show_entries',
      'frame=best_effort_timestamp_time,key_frame',
      '-of',
      'json',
      mp4,
    ],
    { encoding: 'utf8', maxBuffer: 8 * 1024 ** 2 },
  ),
)
assert.equal(frames.length, movie.count)
assert.ok(frames.every((f, i) => Math.abs(Number(f.best_effort_timestamp_time) - i / fps) < 0.000001))
const points = new Set([0, 1, end - 1, ...trajectory.stops.map((p) => Math.min(p.frame, end - 1))])
const report = {
  world: movie.world,
  mp4: movie.mp4.sha256,
  pts: frames.length,
  keys: frames.filter((f) => f.key_frame).length,
  decoded: [],
  independent: [],
}
const raw = (i) => readFile(join(input, 'frames', number(i) + '.png'))
// A separate job rendered every fifth second before the contiguous pass.
// The final key is outside the movie and was captured independently.
if (process.env.CHECKPOINTS) {
  const dir = process.env.CHECKPOINTS
  const arrival = process.env.ARRIVAL ?? 'artifacts/arrival'
  const pilot = await read(dir, 'results.json')
  const still = await read(arrival, 'results.json')
  for (const pass of [pilot, still]) {
    assert.equal(pass.world, movie.world)
    assert.equal(pass.engine, movie.engine)
    assert.deepEqual(pass.host, movie.host)
    assert.deepEqual(
      [pass.settings.width, pass.settings.height, pass.settings.fps],
      [width, height, fps],
    )
  }
  const skip = 5 * fps
  assert.deepEqual(
    [pilot.settings.start, pilot.settings.end, pilot.settings.stride, pilot.count],
    [0, end + 1, skip, 25],
  )
  assert.deepEqual([still.settings.start, still.count], [end, 1])
  const digest = createHash('sha256')
  report.checkpoints = []
  for (let frame = 0; frame <= end; frame += skip) {
    const file = number(frame) + '.png'
    const a = await readFile(join(dir, 'frames', file))
    const b = frame === end ? await readFile(join(arrival, 'frames', file)) : await raw(frame)
    const original = sha(a),
      repeated = sha(b)
    digest.update(original)
    if (frame === end) assert.equal(sha(repeated), still.sequenceHash)
    report.checkpoints.push({ frame, original, repeated, ...compare(a, b) })
  }
  assert.equal(digest.digest('hex'), pilot.sequenceHash)
}
for (const cut of origin.crossings) {
  for (const i of [cut.frame - 1, cut.frame]) {
    points.add(i)
    const a = await raw(i),
      b = await readFile(join(out, 'origins', number(i) + '.png'))
    const fixed = sha(b)
    assert.equal(fixed, cut.original[i - cut.frame + 1])
    report.independent.push({ frame: i, original: sha(a), fixed, ...compare(a, b) })
  }
}
const wanted = [...points].sort((a, b) => a - b)
const mask = wanted.map((i) => 'eq(n\\,' + i + ')').join('+')
const decode = (...args) =>
  execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-y', '-i', mp4, ...args], {
    maxBuffer: 64 * 1024 ** 2,
  })
decode(
  '-vf',
  'select=' + mask + ',scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=rgb24',
  '-fps_mode',
  'passthrough',
  '-start_number',
  '0',
  join(dir, '%03d.png'),
)
for (const [i, frame] of wanted.entries()) {
  const bytes = await raw(frame)
  const compressed = await readFile(join(dir, String(i).padStart(3, '0') + '.png'))
  const rgb = measureRGB(bytes, compressed)
  report.decoded.push({ frame, original: sha(bytes), png: sha(compressed), ...rgb })
  assert.ok(rgb.sigma > 12 && rgb.mean < 6 && rgb.p99 <= 32, JSON.stringify({ frame, rgb }))
}
// Compare temporal steps in a box-filtered 192 x 80 monochrome decode.
// These changes include composition, precipitation, clouds and motion.
const n = 192 * 80
const bytes = decode(
  '-vf',
  'scale=192:80:flags=area:in_range=tv:out_range=pc,format=gray',
  '-fps_mode',
  'passthrough',
  '-f',
  'rawvideo',
  'pipe:1',
)
assert.equal(bytes.length, n * movie.count)
const movement = []
const signatures = new Set()
for (let i = 0; i < movie.count; i++) {
  const next = bytes.subarray(n * i, n * (i + 1))
  signatures.add(sha(next))
  if (i === 0) continue
  let sum = 0
  for (let j = 0; j < n; j++) sum += Math.abs(next[j] - bytes[(i - 1) * n + j])
  movement.push({ frame: i, mean: sum / n })
}
const measure = (window) => {
  const sorted = window.map((v) => v.mean).sort((a, b) => a - b)
  return {
    min: sorted[0],
    median: sorted[Math.ceil(sorted.length / 2) - 1],
    p95: sorted[Math.ceil(0.95 * sorted.length) - 1],
    max: sorted.at(-1),
  }
}
const steps = origin.crossings.map(({ frame }) => ({
  frame,
  delta: movement[frame - 1].mean,
  neighbours: measure(movement.filter((it) => it.frame !== frame && Math.abs(it.frame - frame) <= fps)),
}))
report.motion = {
  distinct: signatures.size,
  summary: measure(movement),
  largest: movement.toSorted((a, b) => b.mean - a.mean).slice(0, 10),
  steps,
}
const list = (await readFile(join(input, 'SHA256SUMS.txt'), 'utf8')).trimEnd().split('\n')
const digest = createHash('sha256')
assert.equal(list.length, movie.count)
let size = 0
for (const [i, line] of list.entries()) {
  const bytes = await raw(i)
  const h = sha(bytes)
  assert.equal(line, h + '  frames/' + number(i) + '.png')
  digest.update(h)
  size += bytes.length
}
report.pngBytes = size
report.sequenceHash = digest.digest('hex')
assert.equal(report.sequenceHash, movie.sequenceHash)
await writeFile(join(out, 'film.json'), json(report))
console.log(
  'Complete',
  report.pts,
  'presentation times,',
  wanted.length,
  'decodes checked. Mean errors',
  Math.max(...report.decoded.map((v) => v.mean)),
  Math.max(...report.independent.map((v) => v.mean)),
)
console.log(report.motion)
