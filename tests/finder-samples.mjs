// Measure retrieval under known transformations, independently of
// subjective similarity between a photograph and a rendered scene.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { parseWorld } from 'everlight-engine/core'
import { sha, json } from '../scripts/sequence/store.mjs'
import { signature, descriptor, rank, distinct, addView, windowRect } from '../scripts/finder/image.mjs'

const root = process.env.OUT ?? 'artifacts/finder'
const html = await readFile(join(root, 'everlight-finder.ko.html'), 'utf8')
const record = JSON.parse(await readFile(join(root, 'results.json'), 'utf8'))
assert.equal(sha(html), record.html)
const { photos, views, worlds } = JSON.parse(html.split('id="catalog">')[1].split('</script>')[0])
assert.deepEqual(
  record.photos.map((p) => p.serial),
  photos.map((p) => p.serial),
)
assert.equal(views.length, record.views.length)
const bytes = (url) => Buffer.from(url.split(',')[1], 'base64')
for (const p of photos) {
  assert.equal(p.sha256, sha(bytes(p.image)))
  assert.equal(p.sha256, sha(await readFile('examples/studio/assets/references/' + p.serial + '.jpg')))
}
for (const view of views) view.feature = descriptor(view.lab)
assert.deepEqual(windowRect(960, 640, 0), { x: 0, y: 0, w: 960, h: 400 })
assert.deepEqual(windowRect(960, 640), { x: 0, y: 120, w: 960, h: 400 })
assert.deepEqual(windowRect(960, 640, 1), { x: 0, y: 240, w: 960, h: 400 })
assert.deepEqual(windowRect(1200, 400, 0.25), { x: 60, y: 0, w: 960, h: 400 })
assert.throws(() => windowRect(23, 100))
assert.throws(() => windowRect(240, 100, 1.1))
const sample = { data: new Uint8Array(24 * 10 * 4).fill(255), width: 24, height: 10 }
const white = signature(sample)
assert.deepEqual(white.slice(0, 3), [10000, 0, 0])
assert.ok(descriptor(white).layout.every(Number.isFinite))
sample.data[3] = 0
assert.throws(() => signature(sample))
assert.throws(() => rank(null, views, 2))
assert.throws(() => addView(worlds[0], views[0], '../../x'))
assert.throws(() => addView(addView(worlds[0], views[0]), views[0]))
const light = Uint8Array.from({ length: 256 }, (_, v) => {
  const u = v / 255
  const scaled = (u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4) * 2 ** -0.5
  return Math.round(255 * (scaled <= 0.0031308 ? 12.92 * scaled : 1.055 * scaled ** (1 / 2.4) - 0.055))
})
const stats = { jpeg: [], exposure: [], shift: [] }
const scope = [0, 0.4, 1]
function measure(test, input, index, width = 960, height = 400) {
  const query = descriptor(signature({ data: input, width, height }))
  const scores = scope.map((lambda) => {
    const ranked = rank(query, views, lambda)
    return ranked.findIndex((v) => v.index === index) + 1
  })
  stats[test].push(scores)
}
let pairs = 0
for (const [index, v] of views.entries()) {
  const reference = record.views[index]
  assert.equal(reference.jpeg, sha(bytes(v.image)))
  assert.equal(reference.lab, sha(json(v.lab)))
  const ranked = rank(v.feature, views)
  assert.equal(ranked[0].index, index)
  assert.equal(ranked[0].distance, 0)
  const chosen = distinct(ranked, views, 5)
  assert.equal(chosen.length, 5)
  assert.equal(chosen[0].index, index)
  assert.equal(new Set(chosen.map((s) => s.index)).size, chosen.length)
  for (const serial of [undefined, ...photos.map((p) => p.serial)]) {
    const world = worlds[v.world]
    const asText = JSON.stringify(addView(world, v, serial))
    const result = parseWorld(asText)
    assert.equal(result.bookmarks[0].reference, serial)
    assert.deepEqual(result.bookmarks[0].eye, v.pose.eye)
    assert.deepEqual(result.bookmarks[0].target, v.pose.target)
    assert.equal(result.bookmarks[0].fov, v.pose.fov)
    assert.equal(result.bookmarks[0].frame, v.frame)
    assert.equal(result.bookmarks[0].id, 'finder')
    result.bookmarks.shift()
    assert.deepEqual(result, world)
    pairs++
  }
  const data = execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-threads',
      '1',
      '-f',
      'mjpeg',
      '-i',
      'pipe:0',
      '-threads',
      '1',
      '-frames:v',
      '1',
      '-pix_fmt',
      'rgba',
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    { input: bytes(v.image), maxBuffer: 2 * 1024 * 1024 },
  )
  assert.equal(data.byteLength, 960 * 400 * 4)
  measure('jpeg', data, index)
  const dark = Buffer.from(data)
  for (let i = 0; i < data.length; i++) if (i % 4 !== 3) dark[i] = light[data[i]]
  measure('exposure', dark, index)
  // Move the content by 12px horizontally and 5px vertically (1.25%).
  // Clamp the edge instead of inserting a coloured bar.
  const moved = Buffer.allocUnsafe(data.length)
  for (let j = 0; j < 400; j++) {
    const row = Math.max(0, j - 5) * 960 * 4
    const dst = j * 960 * 4
    data.copy(moved, dst + 48, row, row + (960 - 12) * 4)
    moved.fill(data.subarray(row, row + 4), dst, dst + 48)
  }
  measure('shift', moved, index)
}
const outcomes = {}
for (const [test, arrays] of Object.entries(stats)) {
  outcomes[test] = scope.map((colour, c) => {
    const ranks = arrays.map((s) => s[c])
    return {
      colour,
      first: ranks.filter((n) => n === 1).length,
      top5: ranks.filter((n) => n <= 5).length,
      median: ranks.toSorted((a, b) => a - b)[Math.ceil(ranks.length / 2) - 1],
      worst: Math.max(...ranks),
      misses: ranks.flatMap((rank, i) => (rank > 1 ? [{ key: views[i].key, rank }] : [])),
    }
  })
  console.log(
    test,
    outcomes[test].map((s) => [s.first, s.top5, s.worst]),
  )
}
await writeFile(
  join(root, 'samples.json'),
  json({ html: record.html, sourceCount: views.length, pairs, outcomes }),
)
console.log(
  'PASS',
  photos.length,
  'unmodified photos,',
  pairs,
  'world combinations',
  views.length,
  'self matches',
)
