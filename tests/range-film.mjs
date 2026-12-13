import assert from 'node:assert/strict'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { videoChecks } from './motion-checks.mjs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { compare, measureRGB } from './pixels.mjs'
import { number, fingerprint } from '../scripts/sequence/store.mjs'
import { parseWorld, groundCover, evaluate, fps, surveyCamera } from 'astra-engine/core'
import { compileExample } from '../examples/compile.mjs'

const root = process.env.OUT ?? 'artifacts/range-walk'
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const json = async (file) => JSON.parse(await readFile(file, 'utf8'))
const engine = await fingerprint()
const { ff, timestamps } = videoChecks(root)
const ids = ['06-skye', '07-wadi-rum']
const frames = 34 * fps
function summarize(list) {
  const ascending = list.toSorted((a, b) => a.mean - b.mean)
  const p = (n) => ascending[Math.ceil(n * list.length) - 1].mean
  return {
    count: list.length,
    min: ascending[0].mean,
    p50: p(0.5),
    p95: p(0.95),
    peak: ascending.at(-1),
  }
}
const results = []
for (const id of ids) {
  const src = await readFile('worlds/' + id + '.json', 'utf8')
  const doc = parseWorld(src)
  const { terrain } = await compileExample(doc)
  const cache = groundCover(doc, terrain)
  const movie = await json(join(root, id, 'results.json'))
  const seek = await json(join(root, id + '-seek', 'results.json'))
  assert.equal(movie.world, hash(src))
  assert.equal(seek.world, movie.world)
  assert.equal(seek.engine, engine)
  assert.equal(movie.engine, engine)
  assert.deepEqual(seek.host, movie.host)
  assert.equal(movie.count, frames)
  assert.equal(movie.distinct, frames)
  assert.deepEqual([movie.settings.width, movie.settings.height, movie.settings.fps], [1440, 600, fps])
  assert.deepEqual([seek.count, seek.settings.stride], [3, frames / 2])
  const video = id + '/sequence.mp4'
  assert.equal(hash(await readFile(join(root, video))), movie.mp4.sha256)
  assert.equal(timestamps(video), frames)
  const source = (i) => readFile(join(root, id, 'frames', number(i) + '.png'))
  const independent = (i) => readFile(join(root, id + '-seek', 'frames', number(i) + '.png'))
  const report = {
    id,
    movie,
    seek: seek.sequenceHash,
    path: surveyCamera(doc, terrain),
    comparison: [],
    decoded: [],
  }
  assert.ok(!report.path.submerged && !report.path.outside && !report.path.noDirection)
  const selected = [0, frames / 4, frames / 2, (3 * frames) / 4, frames - 1]
  const decode = id + '-decoded'
  await mkdir(join(root, decode), { recursive: true })
  ff(
    '-i',
    video,
    '-vf',
    'select=' +
      selected.map((n) => 'eq(n\\,' + n + ')').join('+') +
      ',scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=rgb24',
    '-fps_mode',
    'passthrough',
    '-start_number',
    '0',
    decode + '/%03d.png',
  )
  for (const [i, frame] of selected.entries()) {
    const original = await source(frame)
    const output = await readFile(join(root, decode, String(i).padStart(3, '0') + '.png'))
    const distance = measureRGB(original, output)
    assert.ok(
      distance.sigma > 12 && distance.mean < 6 && distance.p99 <= 32,
      JSON.stringify({ frame, distance }),
    )
    report.decoded.push({ frame, png: hash(original), ...distance })
    if (frame === 0 || frame === frames / 2) {
      const direct = await independent(frame)
      report.comparison.push({ frame, separate: hash(direct), ...compare(original, direct) })
    }
  }
  report.end = hash(await independent(frames))
  // Use small monochrome decodes to locate large temporal changes. This
  // metric includes all camera, wind and lighting changes in each shot.
  const raw = ff(
    '-i',
    video,
    '-vf',
    'scale=192:80:flags=area:in_range=tv:out_range=pc,format=gray',
    '-fps_mode',
    'passthrough',
    '-f',
    'rawvideo',
    'pipe:1',
  )
  const area = 192 * 80
  assert.equal(raw.length, frames * area)
  const changes = [],
    signature = new Set()
  for (let i = 0; i < frames; i++) {
    const {
      pose: { eye },
    } = evaluate(doc, i / fps)
    const shift = cache.update(eye[0], eye[2])
    const next = raw.subarray(i * area, (i + 1) * area)
    signature.add(hash(next))
    if (!i) continue
    let change = 0
    for (let j = 0; j < area; j++) change += Math.abs(next[j] - raw[(i - 1) * area + j])
    changes.push({ frame: i, mean: change / area, shift })
  }
  report.motion = {
    distinct: signature.size,
    all: summarize(changes),
    cellBoundary: summarize(changes.filter((s) => s.shift)),
  }
  results.push(report)
  console.log(
    id,
    report.comparison.map((row) => row.mean),
    report.motion,
  )
}
const name = 'Astra-Ranges.mp4'
await writeFile(join(root, 'list.txt'), ids.map((id) => 'file ' + id + '/sequence.mp4\n').join(''))
ff('-f', 'concat', '-i', 'list.txt', '-c:v', 'copy', '-movflags', '+faststart', name)
const count = timestamps(name)
assert.equal(count, frames * ids.length)
const combined = { file: name, frames: count, sha256: hash(await readFile(join(root, name))) }
await writeFile(join(root, 'results.json'), JSON.stringify({ combined, results }, null, 2) + '\n')
console.log(combined)
