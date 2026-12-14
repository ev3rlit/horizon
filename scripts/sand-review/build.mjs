// A portable wipe viewer. Require matching render inputs, world files and
// frame hashes so stale PNGs cannot silently accompany a new benchmark.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fingerprint, sha } from '../sequence/store.mjs'

const source = (path) => readFile(path, 'utf8')
const json = async (path) => JSON.parse(await source(path))
const dir = 'artifacts/sand-webgpu'
const engine = await fingerprint()
const stills = await json(join(dir, 'results.json'))
const shot = await json('artifacts/sand-reel/review.json')
const motion = await json('artifacts/sand-stability-webgpu/results.json')
for (const report of [stills, shot, motion])
  assert.equal(report.engine, engine, 'Render inputs changed. Re-run the sand checks.')
assert.equal(stills.device.api, 'WebGPU')
assert.equal(shot.world, sha(await source('docs/shots/08-namib-wind.json')))
const movie = await readFile('artifacts/sand-reel/sequence.mp4')
assert.equal(sha(movie), shot.mp4.sha256)
const [sea, rum] = stills.worlds
assert.deepEqual([sea.id, rum.id], ['08-namib', '07-wadi-rum'])
const lookup = {}
for (const row of stills.worlds) {
  const text = await source('worlds/' + row.id + '.json')
  assert.equal(sha(text), row.sha256)
  const w = JSON.parse(text)
  lookup[row.id] = { w, row }
}
const assets = {}
// The labels and values on both sides refer to the same view, time and sun.
const pairs = [
  [sea.id, 'ripples', 'before', 'after'],
  [rum.id, 'shelter', 'before', 'after'],
  [rum.id, 'transport', 'overview', 'bed'],
  [sea.id, 'ripples', 'after', 'wind'],
  [sea.id, 'ripples', 'no-ripples', 'after'],
  [sea.id, 'ripples', 'no-saltation', 'gust'],
]
const views = []
for (const [id, bookmark, left, right] of pairs) {
  const { w, row } = lookup[id]
  const mark = w.bookmarks.find((v) => v.id === bookmark)
  const keys = []
  for (const side of [left, right]) {
    const key = id + '-' + side
    if (!assets[key]) {
      const bytes = await readFile(join(dir, key + '.png'))
      assert.equal(sha(bytes), row.captures[side], key)
      assets[key] = 'data:image/png;base64,' + bytes.toString('base64')
    }
    keys.push(key)
  }
  views.push({
    keys,
    id,
    bookmark,
    frame: mark.frame,
    fov: mark.fov,
    heading: w.terrain.elevation.dunes.heading,
  })
}
const payload = {
  views,
  assets,
  width: stills.width,
  height: stills.height,
  video: 'data:video/mp4;base64,' + movie.toString('base64'),
  device: stills.device.name,
  marks: stills.worlds.map(({ after }) => after),
  temporal: motion.shots.find((v) => v.mark === 'grains').trace,
  frames: shot.frames,
  clearance: shot.camera.minimum.meters,
  hash: shot.mp4.sha256,
  notices: (
    await Promise.all(
      ['worlds/relief', 'assets/desert', 'assets/tundra', 'assets/sky'].map((dir) =>
        source(dir + '/NOTICE.txt'),
      ),
    )
  ).join('\n'),
}
const template = await source('scripts/sand-review/index.html')
const script = await source('scripts/sand-review/view.js')
const html = template
  .replace('/*STYLE*/', await source('scripts/sand-review/view.css'))
  .replace('/*VIEW*/', () => script)
  .replace('/*DATA*/', () => JSON.stringify(payload).replaceAll('<', '\\u003c'))
const output = 'artifacts/astra-sand-review.ko.html'
await writeFile(output, html)
console.log(output, views.length, 'views', Object.keys(assets).length, 'PNGs', shot.frames, 'frames')
