// Build a self-contained path/terrain inspection sheet for the 16 s check.
// INPUT selects the directory containing the movie and the terrain-reel folder.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { parseWorld } from 'everlight-engine/core'
import { hash, trackShots } from './motion/tracks.mjs'

const root = process.env.INPUT ?? 'artifacts'
const out = process.env.OUT ?? 'artifacts/motion'
const read = (path) => readFile(path, 'utf8')
const { version } = JSON.parse(await read('package.json'))
const source = join(root, 'terrain-reel')
const reel = JSON.parse(await read(join(source, 'results.json')))
const movie = await readFile(join(root, 'everlight-engine-' + version + '-terrain-check.mp4'))
assert.equal(reel.sha256, hash(movie))
assert.equal(reel.version, version)
const tracks = await trackShots()
const { width, height, fps, count, shots } = tracks
assert.deepEqual(
  [reel.width, reel.height, reel.fps, reel.count, reel.shots.length],
  [width, height, fps, count * shots.length, shots.length],
)
const worlds = {}
const sources = new Set()
let i = 0
const proofs = shots.map((shot, k) => {
  const { id, first, frames, seed, label, points, sha256 } = shot
  const r = reel.shots[k]
  const last = frames.at(-1)
  assert.deepEqual(
    [r.id, r.seed, r.start, r.end, r.first, r.last],
    [id, seed, frames[0].eye, last.eye, first, first + count - 1],
  )
  return {
    id,
    label,
    sha256,
    first,
    last: r.last,
    points,
    travel: last.travel,
    range: frames[0].pins.map((p) => p.range),
    actual: last.pins.map((p) => p.actual),
    translationOnly: last.pins.map((p) => p.shift),
    minHeight: Math.min(...frames.map((f) => f.clearance)),
    maxHeight: Math.max(...frames.map((f) => f.clearance)),
  }
})
for (const [k, shot] of shots.entries()) {
  const text = await read('examples/studio/worlds/' + shot.id + '.json')
  assert.equal(shot.sha256, hash(text))
  const world = (worlds[shot.id] = parseWorld(text))
  const marks = world.bookmarks ?? []
  const used = new Set(
    [marks, world.architecture.features, world.rocks ?? [], world.meadows ?? []]
      .flat()
      .map((item) => item.id),
  )
  const digest = createHash('sha256')
  for (let j = 0; j < count; j++) {
    const name = String(i++).padStart(4, '0') + '.png'
    const key = hash(await readFile(join(source, name)))
    assert.ok(!sources.has(key), '중복된 원본 프레임 ' + name)
    sources.add(key)
    digest.update(key)
    const frame = shot.first + j
    const { eye, target, fov } = shot.frames[j]
    let id = 'motion-' + frame
    for (let n = 2; used.has(id); n++) id = 'motion-' + frame + '-' + n
    const mark = { id, label: '시차 관찰 · #' + frame, frame, eye, target, fov }
    parseWorld(JSON.stringify({ ...world, bookmarks: [...marks, mark] }, null, 2) + '\n')
    // Send the inspected bookmark to the sheet. Every saved file starts
    // from the same source, so adding one mark does not affect another.
    shot.frames[j].mark = mark
  }
  assert.equal(digest.digest('hex'), reel.shots[k].sequenceHash)
}
const readPart = (path) => read(new URL('motion/' + path, import.meta.url))
const [css, js] = await Promise.all([readPart('panel.css'), readPart('panel.js')])
assert.ok(!/<\/script/i.test(js))
const html = (await readPart('index.html'))
  .replace('/*CSS*/', () => css)
  .replace('/*APP*/', () => js)
  .replace('/*DATA*/', () => JSON.stringify({ ...tracks, version, worlds }).replaceAll('<', '\\u003c'))
  .replace('/*MOVIE*/', () => movie.toString('base64'))
await mkdir(out, { recursive: true })
await writeFile(join(out, 'everlight-motion.ko.html'), html)
await writeFile(
  join(out, 'results.json'),
  JSON.stringify(
    {
      version,
      width,
      height,
      fps,
      countPerShot: count,
      count: i,
      mp4: hash(movie),
      html: hash(html),
      shots: proofs,
    },
    null,
    2,
  ) + '\n',
)
console.log(
  'Verified motion sheet',
  i,
  'frames',
  3 * i,
  'projected points',
  Buffer.byteLength(html),
  'bytes',
)
