// Verify 61 pairs of engine renders and embed them alongside a measured
// profile, seven unmodified Commons images and two original world documents.
// --movie additionally downscales the long sequence from the original PNGs.
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { fps } from 'everlight-engine/core'
import { profile, last, stride, gate } from './crossing/profile.mjs'
import { sha, number, json, fingerprint } from './sequence/store.mjs'
import { checkTools, encode } from './sequence/encode.mjs'

const { values } = parseArgs({ options: { movie: { type: 'boolean' } } })
const pilots = process.env.PILOTS ?? 'artifacts/pilots'
const out = process.env.OUT ?? 'artifacts/crossing/study'
const read = (path) => readFile(path, 'utf8')
const readJSON = async (path) => JSON.parse(await read(path))
const { version } = await readJSON('package.json')
const { worlds, files, rows, marks, triangles, errors } = await profile()
const engine = await fingerprint()
await mkdir(out, { recursive: true })
const report = {
  version,
  engine,
  worlds,
  triangles,
  fps,
  stride,
  last,
  gate,
  errors,
  photos: [],
  shots: [],
}

const photos = []
const { photos: library } = await readJSON('docs/references/terrain.json')
for (const mark of marks) {
  const entry = library.find((item) => item.serial === mark.reference)
  assert.ok(entry && /^https:\/\/commons\.wikimedia\.org\//.test(entry.file))
  assert.ok(/^https:\/\/creativecommons\.org\/licenses\//.test(entry.licenseURL))
  const data = await readFile('examples/studio/assets/references/' + mark.reference + '.jpg')
  assert.equal(sha(data), entry.sha256)
  report.photos.push({ serial: entry.serial, sha256: entry.sha256, frame: mark.frame })
  photos.push({ ...entry, jpeg: data.toString('base64') })
}

async function verify(dir, hash, settings, action) {
  const sequence = await readJSON(join(dir, 'results.json'))
  assert.equal(sequence.world, hash)
  assert.equal(sha(await readFile(join(dir, 'world.json'))), hash)
  assert.equal(sequence.engine, engine)
  const { width, height, start, end, stride: skip } = settings
  assert.deepEqual(
    [
      sequence.settings.fps,
      sequence.settings.width,
      sequence.settings.height,
      sequence.settings.start,
      sequence.settings.end,
      sequence.settings.stride,
    ],
    [fps, width, height, start, end, skip],
  )
  assert.equal(sequence.count, Math.ceil((end - start) / skip))
  assert.equal(sequence.distinct, sequence.count)
  const sum = createHash('sha256')
  for (let frame = start; frame < end; frame += skip) {
    const path = join(dir, 'frames', number(frame) + '.png')
    const bytes = await readFile(path)
    assert.equal(bytes.readUInt32BE(16), width)
    assert.equal(bytes.readUInt32BE(20), height)
    const png = sha(bytes)
    sum.update(png)
    if (action) action(path, png, frame)
  }
  assert.equal(sum.digest('hex'), sequence.sequenceHash)
  return sequence
}

const plates = []
const small = { width: gate[0], height: gate[1], start: 0, end: last + 1, stride }
let host
for (const [index, name] of ['base-actual', 'detail-actual'].entries()) {
  const images = [],
    hashes = []
  const job = await verify(join(pilots, name), worlds[index], small, (path, png, frame) => {
    const jpeg = execFileSync('ffmpeg', [
      '-v',
      'error',
      '-i',
      path,
      '-vf',
      'scale=out_color_matrix=bt601:in_range=pc:out_range=pc,format=yuvj444p',
      '-q:v',
      '2',
      '-frames:v',
      '1',
      '-c:v',
      'mjpeg',
      '-f',
      'image2pipe',
      'pipe:1',
    ])
    images.push(jpeg.toString('base64'))
    hashes.push({ frame, png, jpeg: sha(jpeg) })
  })
  host ??= job.host
  assert.deepEqual(job.host, host)
  report.shots.push({ world: job.world, sequence: job.sequenceHash, hashes })
  plates.push(images)
  console.log(name, images.length, job.sequenceHash)
}
report.host = host
let encoded = ''
if (values.movie) {
  const dir = process.env.INPUT ?? 'artifacts/flight'
  const settings = { width: 1920, height: 800, start: 0, end: last, stride: 1, fps }
  const original = await verify(dir, worlds[1], settings)
  assert.deepEqual(original.host, host)
  const destination = join(out, 'review.mp4')
  report.movie = {
    source: original.sequenceHash,
    ...(await encode(dir, settings, checkTools(), { destination, proxy: gate })),
  }
  const bytes = await readFile(destination)
  assert.equal(sha(bytes), report.movie.sha256)
  encoded = bytes.toString('base64')
}
const load = (part) => read(new URL('./crossing/' + part, import.meta.url))
const [template, css, js, relief, materials] = await Promise.all([
  load('study.html'),
  load('study.css'),
  load('study.js'),
  read('examples/studio/worlds/relief/NOTICE.txt'),
  read('examples/studio/assets/tundra/NOTICE.txt'),
])
assert.ok(!/<\/script/i.test(js))
const profileRows = rows.map((row) => row.map((v) => Number(v.toFixed(5))))
report.profile = sha(JSON.stringify(profileRows))
const data = {
  version,
  files,
  triangles,
  rows: profileRows,
  errors,
  plates,
  marks,
  photos,
  fps,
  stride,
  last,
  notice: relief + '\n' + materials,
}
const page = template
  .replace('/*CSS*/', () => css)
  .replace('/*APP*/', () => js)
  .replace('/*DATA*/', () => JSON.stringify(data).replaceAll('<', '\\u003c'))
  .replace('/*MOVIE*/', () => encoded)
report.html = sha(page)
const file = values.movie ? 'everlight-crossing.ko.html' : 'everlight-crossing-pairs.ko.html'
await writeFile(join(out, file), page)
await writeFile(join(out, values.movie ? 'results.json' : 'pairs.json'), json(report))
console.log(file, Buffer.byteLength(page), report.html)
