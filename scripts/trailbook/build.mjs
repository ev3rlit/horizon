import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { parseWorld } from 'astra-engine/core'
import { directory, fileName, lossless, read, json, hash, write } from './views.mjs'
import { fingerprint } from '../sequence/store.mjs'
import { quality } from './quality.mjs'

const plan = await read(join(directory, 'plan.json'))
const { regions, size, stops } = JSON.parse(plan)
const { version } = await json('package.json')
const report = await json(join(directory, 'results.json'))
assert.equal(report.version, version)
assert.equal(report.engine, await fingerprint(), 'Re-render after changing engine inputs.')
assert.equal(report.plan, hash(plan), 'Re-render the edited plan.')
const refs = await json('docs/references/ranges.json')
const source = (name) => read('scripts/trailbook/' + name)
const binary = async (file, sha) => {
  const bytes = await readFile(file)
  assert.equal(hash(bytes), sha, file + ' changed.')
  return bytes
}
const url = (buffer, ext = 'png') => 'data:image/' + ext + ';base64,' + buffer.toString('base64')
const rows = []
const unique = new Map(report.captures.map((c) => [c.name, c]))
assert.equal(unique.size, report.captures.length)
const take = new Set()
for (const group of regions) {
  const { id, map, views } = group
  const src = await read('worlds/' + id + '.json')
  assert.equal(group.source, hash(src), 'Re-render the modified world ' + id)
  const w = (group.world = parseWorld(src))
  map.url = url(await binary(join(directory, map.image), map.sha256))
  const marks = views.filter((v) => v.kind === 'bookmark')
  assert.deepEqual(
    marks.map((v) => v.mark),
    w.bookmarks,
  )
  for (const view of views) {
    const { mark, scales } = view
    if (mark.reference) {
      const photo = refs.photos.find((p) => p.serial === mark.reference)
      assert.ok(photo)
      const bytes = await binary('assets/references/' + photo.serial + '.jpg', photo.sha256)
      view.photo = { ...photo, url: url(bytes, 'jpeg') }
    }
    const frames = []
    for (const scale of scales) {
      const png = lossless(mark, scales)
      const name = fileName(id, mark.id, scale) + (png ? '.png' : '.jpg')
      const capture = unique.get(name)
      assert.equal(capture?.frame, mark.frame)
      assert.equal(capture.scale, scale)
      assert.equal(capture.width, size.width * scale)
      assert.equal(capture.height, size.height * scale)
      assert.equal(capture.bloom, w.render.bloom)
      const bytes = await binary(join(directory, 'frames', name), capture.sha256)
      take.add(name)
      frames.push({ bytes, meta: capture })
    }
    const base = frames.find((f) => f.meta.scale === 1)
    view.frames = frames.map(({ bytes, meta }) => {
      const metrics = base && quality(base.bytes, bytes)
      if (base) {
        assert.ok(metrics.ssim8 <= 1 && metrics.ssim8 > 0)
        if (meta.scale === 1) assert.equal(metrics.ssim8, 1)
        rows.push({ ...meta, ...metrics })
      }
      return { ...meta, metrics, url: url(bytes, meta.name.endsWith('.png') ? 'png' : 'jpeg') }
    })
  }
}
assert.equal(take.size, unique.size)
const notices = (
  await Promise.all(['worlds/relief', 'assets/tundra', 'assets/sky'].map((p) => read(p + '/NOTICE.txt')))
).join('\n')
const payload = {
  version,
  regions,
  stops,
  size,
  notices,
  device: report.device,
  captureCount: take.size,
}
const css = await source('book.css'),
  app = await source('book.js')
const html = (await source('index.html'))
  .replace('/*STYLES*/', () => css)
  .replace('/*APP*/', () => app)
  .replace('/*DATA*/', () => JSON.stringify(payload).replaceAll('<', '\\u003c'))
await write('quality.json', {
  version,
  engine: report.engine,
  device: report.device,
  browser: report.browser,
  size,
  rows,
})
await writeFile(join(directory, 'astra-trailbook.ko.html'), html)
console.log(
  'Built',
  take.size,
  'captures ·',
  rows.length,
  'resolution samples ·',
  Buffer.byteLength(html),
  'bytes',
)
