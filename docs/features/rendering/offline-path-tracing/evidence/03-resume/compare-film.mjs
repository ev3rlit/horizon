// Optional audit of the identity migration. There is no legacy re-render in the normal acceptance path.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
const load = (dir) => JSON.parse(readFileSync(join(dir, 'film-structure.json')))
const before = load(process.argv[2] ?? fileURLToPath(new URL('clips/', import.meta.url)))
const after = load(process.argv[3] ?? fileURLToPath(new URL('./', import.meta.url)))
assert.equal(after.frames.length, 288)
assert.equal(before.frames.length, after.frames.length)
assert.notEqual(before.job.source, after.job.source)
assert.notEqual(before.key, after.key)
assert.equal(before.audio, after.audio)
assert.deepEqual(before.decoded, after.decoded)
const measurements = []
for (const [n, { data }] of after.frames.entries()) {
  const a = before.frames[n].data
  assert.notEqual(a.key, data.key)
  assert.equal(a.frame, n)
  assert.equal(data.frame, n)
  assert.deepEqual(a.samples, data.samples)
  assert.equal(a.png, data.png)
  assert.equal(Object.keys(data.hashes).length, 9)
  assert.deepEqual(a.hashes, data.hashes)
  assert.equal(a.maxPassError, data.maxPassError)
  assert.equal(a.maxRoundingError, data.maxRoundingError)
  measurements.push([n, data.png, data.hashes, after.decoded[n]])
}
console.log(
  JSON.stringify(
    {
      before: before.job.source,
      after: after.job.source,
      views: measurements.length,
      linearLayerMatches: measurements.length * 9,
      pngMatches: measurements.length,
      decodedMatches: after.decoded.length,
      hashes: createHash('sha256').update(JSON.stringify(measurements)).digest('hex'),
    },
    null,
    2,
  ),
)
