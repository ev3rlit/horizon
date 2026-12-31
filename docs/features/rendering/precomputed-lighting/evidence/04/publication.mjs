// What was bound at each photo, separately from the diagnostic per-pixel
// confidence and the independent timing run. Never infer confidence from a count.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { PNG } from 'pngjs'
const [dir, review] = process.argv.slice(2)
const rows = JSON.parse(readFileSync(review))
assert.equal(rows.length, 20)
const records = rows.map(({ api, host, id, build, size, sha256 }) => {
  const raw = readFileSync(join(dir, [host, api, id, 'review'].join('-') + '.json'))
  assert.equal(createHash('sha256').update(raw).digest('hex'), sha256)
  const doc = JSON.parse(raw)
  assert.deepEqual(
    [doc.api, doc.host, doc.id, doc.build, doc.size, doc.errors],
    [api, host, id, build, size, []],
  )
  const shots = doc.images.map(({ label, stats, key }) => {
    const {
      policy,
      preparing,
      unsupported,
      published,
      support,
      demanded,
      oldestMs,
      overdue,
      starved,
      allocatedBytes,
      lightingBytes,
      mainGpuMs,
      mainP95,
      refreshGpuMs,
      step,
    } = JSON.parse(stats)
    assert.deepEqual([policy, preparing, unsupported], ['hybrid', false, undefined])
    assert(Number.isSafeInteger(support) && support >= 0 && support <= demanded)
    return {
      label,
      key,
      published,
      bound: support,
      demanded,
      oldestMs,
      overdue,
      starved,
      allocatedBytes,
      lightingBytes,
      mainGpuMs,
      mainP95,
      refreshGpuMs,
      step,
    }
  })
  assert.deepEqual(
    shots.map((s) => s.label),
    ['still', 'edit', 'undo'],
  )
  return { id, api, host, size, build, shots }
})
// A different cache publication schedule can legitimately change a picture.
// Compare decoded RGB in the two hosts, separately from the fixed linear A/B test.
for (const row of records.filter((r) => r.host === 'editor')) {
  const { api, id, size } = row
  const images = ['standalone', 'editor'].map((host) => {
    const r = rows.find((item) => item.host === host && item.api === api && item.id === id)
    assert.equal(r.keys[0], row.shots[0].key)
    const png = readFileSync(join(dir, [host, api, id, 'review-still.png'].join('-')))
    assert.equal(createHash('sha256').update(png).digest('hex'), r.pictures[0])
    const image = PNG.sync.read(png)
    assert.deepEqual([image.width, image.height], size)
    return image.data
  })
  let changed = 0
  let max = 0
  let sum = 0
  for (let i = 0; i < images[0].length; i += 4) {
    let delta = 0
    for (let j = i; j < i + 3; j++) {
      const d = Math.abs(images[0][j] - images[1][j])
      sum += d
      delta = Math.max(delta, d)
    }
    if (delta) changed++
    max = Math.max(max, delta)
  }
  row.stillDifference = { changed, max, mean: sum / (3 * size[0] * size[1]) }
}
console.log(JSON.stringify(records, null, 2))
