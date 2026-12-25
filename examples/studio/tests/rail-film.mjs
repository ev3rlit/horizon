// Validate the eye-height paths independently, then concatenate without
// re-encoding. Verify every presentation time and every decoded YUV frame.
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { readFile, writeFile, rename, rm, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { number, sha, json, fingerprint } from '../scripts/sequence/store.mjs'
import { measureRGB } from '../../../tests/pixels.mjs'

const files = process.env.RAIL ?? 'artifacts/rail'
const base = resolve(process.env.INPUT ?? 'artifacts/rail-run')
const result = (dir) => readFile(join(dir, 'results.json'), 'utf8').then(JSON.parse)
const { fps, results } = await result(files)
assert.equal(fps, 24)
const names = results.map((r) => r.name)
assert.deepEqual(names, [
  '03-krossa',
  '04-stokksnes',
  '05-landmannalaugar',
  'rainline',
  'cottongrass',
  'cloudbreak',
])
const engine = await fingerprint()
const check = { engine, fps, clips: [], decoded: [] }
const all = []
const tool = (name, args) =>
  execFileSync(name, ['-v', 'error', ...args], { cwd: base, encoding: 'utf8', maxBuffer: 8 * 1024 ** 2 })

function frames(movie, n) {
  const lines = tool('ffmpeg', [
    '-xerror',
    '-i',
    movie,
    '-map',
    '0:v:0',
    '-fps_mode',
    'passthrough',
    '-f',
    'framehash',
    '-hash',
    'sha256',
    'pipe:1',
  ])
    .trim()
    .split('\n')
  const hashes = lines.filter((r) => !r.startsWith('#')).map((r) => r.split(',').at(-1).trim())
  assert.equal(hashes.length, n)
  assert.ok(hashes.every((h) => /^[a-f0-9]{64}$/.test(h)))
  return hashes
}

const raw = async (name, frame) => readFile(join(base, name, 'frames', number(frame) + '.png'))
let first = 0
for (const { name, world, frames: count } of results) {
  const dir = join(base, name)
  const job = await result(dir)
  const { settings: s } = job
  assert.equal(sha(await readFile(join(files, name + '.json'))), world)
  assert.equal(sha(await readFile(join(dir, 'world.json'))), world)
  assert.equal(job.world, world)
  assert.equal(job.engine, engine)
  assert.deepEqual(
    [s.fps, s.width, s.height, s.start, s.end, s.stride, job.count, job.distinct],
    [24, 1920, 800, 0, 192, 1, count, count],
  )
  const sum = createHash('sha256')
  const manifest = (await readFile(join(dir, 'SHA256SUMS.txt'), 'utf8')).trim().split('\n')
  assert.equal(manifest.length, count)
  let bytes = 0
  for (let i = 0; i < count; i++) {
    const image = await raw(name, i)
    bytes += image.length
    const h = sha(image)
    assert.equal(manifest[i], h + '  frames/' + number(i) + '.png')
    sum.update(h)
  }
  assert.equal(job.sequenceHash, sum.digest('hex'))
  const file = name + '/sequence.mp4'
  assert.equal(sha(await readFile(join(base, file))), job.mp4.sha256)
  const hashes = frames(file, count)
  assert.equal(new Set(hashes).size, count)
  all.push(...hashes)
  check.clips.push({
    name,
    world,
    first,
    count,
    bytes,
    sequenceHash: job.sequenceHash,
    mp4: job.mp4.sha256,
    yuv: sha(hashes.join('')),
  })
  first += count
  console.log(name, first, job.sequenceHash)
}
const filesList = 'parts-' + randomUUID() + '.txt'
const movie = 'ground-' + randomUUID() + '.mp4'
const decoded = join(base, 'decoded')
await mkdir(decoded, { recursive: true })
try {
  await writeFile(
    join(base, filesList),
    names.map((name) => "file '" + name + "/sequence.mp4'").join('\n') + '\n',
    { flag: 'wx' },
  )
  tool('ffmpeg', [
    '-xerror',
    '-n',
    '-f',
    'concat',
    '-safe',
    '1',
    '-i',
    filesList,
    '-map',
    '0:v:0',
    '-c',
    'copy',
    '-movflags',
    '+faststart',
    movie,
  ])
  const { streams, frames: times } = JSON.parse(
    tool('ffprobe', [
      '-show_frames',
      '-show_entries',
      'frame=best_effort_timestamp_time,key_frame:stream=width,height,avg_frame_rate,nb_frames,codec_name,duration,pix_fmt,color_transfer,color_primaries,color_range,color_space',
      '-of',
      'json',
      movie,
    ]),
  )
  assert.equal(streams.length, 1)
  const [s] = streams
  assert.deepEqual(
    [
      s.codec_name,
      s.width,
      s.height,
      s.avg_frame_rate,
      Number(s.nb_frames),
      Number(s.duration),
      s.pix_fmt,
      s.color_space,
      s.color_range,
      s.color_primaries,
      s.color_transfer,
    ],
    ['h264', 1920, 800, '24/1', first, first / fps, 'yuv420p', 'bt709', 'tv', 'bt709', 'iec61966-2-1'],
  )
  check.stream = s
  assert.equal(times.length, first)
  let maxTimeError = 0
  for (const [i, t] of times.entries()) {
    const error = Math.abs(Number(t.best_effort_timestamp_time) - i / fps)
    assert.ok(error < 0.000001)
    maxTimeError = Math.max(maxTimeError, error)
  }
  check.maxTimeError = maxTimeError
  const hashes = frames(movie, first)
  for (const [i, h] of hashes.entries()) assert.equal(h, all[i], 'Decoded YUV mismatch at ' + i)
  check.yuv = sha(hashes.join(''))
  const shots = []
  for (const clip of check.clips) {
    assert.equal(times[clip.first].key_frame, 1)
    for (const frame of [0, Math.floor(clip.count / 2), clip.count - 1])
      shots.push({ name: clip.name, frame, index: clip.first + frame })
  }
  const mask = shots.map((s) => 'eq(n\\,' + s.index + ')').join('+')
  tool('ffmpeg', [
    '-xerror',
    '-y',
    '-i',
    movie,
    '-vf',
    'select=' + mask + ',scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=rgb24',
    '-fps_mode',
    'passthrough',
    '-start_number',
    '0',
    join(decoded, '%03d.png'),
  ])
  for (const [i, shot] of shots.entries()) {
    const source = await raw(shot.name, shot.frame)
    const bytes = await readFile(join(decoded, String(i).padStart(3, '0') + '.png'))
    const rgb = measureRGB(source, bytes)
    assert.ok(rgb.sigma > 12 && rgb.mean < 6 && rgb.p99 <= 32, JSON.stringify({ shot, rgb }))
    check.decoded.push({ ...shot, source: sha(source), decoded: sha(bytes), ...rgb })
  }
  check.sha256 = sha(await readFile(join(base, movie)))
  await rename(join(base, movie), join(base, 'ground.mp4'))
  await writeFile(join(base, 'film.json'), json(check))
  console.log(
    'PASS',
    first,
    'frame PTS and YUV hashes.',
    check.decoded.length,
    'RGB checks.',
    check.sha256,
  )
} finally {
  for (const entry of [filesList, movie]) await rm(join(base, entry), { force: true })
}
